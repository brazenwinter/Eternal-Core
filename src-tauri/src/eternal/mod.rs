//! Eternal's own Rust layer. Wired into Aster with two lines in lib.rs (`mod eternal;` and
//! `.plugin(eternal::init())`), so upstream merges stay clean. See docs/eternal/LAYOUT.md.
//!
//! New features go in their own modules under this folder, and their commands go on the plugin
//! below, not in lib.rs's `generate_handler!` list. A new command is also listed in build.rs
//! (the "eternal" InlinedPlugin) and called from the frontend as `invoke("plugin:eternal|<name>")`.

use tauri::{plugin::TauriPlugin, AppHandle, Wry};

pub mod aster_guards; // Core 3.3.0: Aster features kept in the tree but switched off
pub mod hltb;
pub mod hltb_page;
pub(crate) mod store;
pub mod steam_controller;
pub mod itad;
pub mod romm;
pub mod romm_files; // Core 3.1.0 (emulation item 3): games of several files, resumable checked downloads, disc lists, updates and DLC
pub mod romm_bios; // Core 3.1.0 (item 4): BIOS files from his own RomM's firmware
pub mod rom_check; // Core 3.1.0 (item 4): why a file won't start (encrypted 3DS, Xbox not XISO, a zip the emulator can't open)
pub mod readiness; // Core 3.1.0 (item 4): each console ready, or the one thing it's missing
pub mod disc_change; // Core 3.1.0 (item 10): Change disc while playing
pub mod start_times; // Core 3.1.0 (item 14): each emulator's start time, for the tour report
pub mod boot_report; // Core 3.3.0: how long Core's own start takes and what Core holds after 2 and 10 minutes, for the tour report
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
// Core 1.4.0, the Steam store: key shops and fees, gg.deals' page, a new game after a Buy.
pub mod keyshops;
pub mod library_watch;
pub mod retro;
pub mod shell_takeover;
pub mod power;

// Core 1.4.0 (Eternal): the MCP server and its tools (docs/eternal/MCP-DESIGN.md). These two lines were
// lost in the 2.0.0 merge (f1c9eb0) and put back here; mcp_status/mcp_set_enabled/mcp::start need them.
pub mod mcp;
pub mod mcp_tools;

// Core 1.4.0: Warp's close (no quit prompts, launchers after a game) and the LG TV.
pub mod warp;
pub mod warp_launchers; // Core 2.0.0: Warp stays over known launchers
pub mod first_frame; // Core 2.1.0: Warp hands over once the game has drawn
pub mod settings_guard; // Core 2.0.0: refuse settings saves that would empty them
pub mod lgtv;
// Core 1.4.0: the Control Center (frame rate, the overlay over games, OptiScaler, Lossless Scaling's
// settings, guides for the game being played).
pub mod presentmon;
pub mod perf_overlay;
pub mod optiscaler;
pub mod optiscaler_ini; // Core 3.3.0: the keys and names Core writes in OptiScaler.ini
pub mod lossless_profile;
pub mod guides;
// Core 2.0.0: the pad follows a second window of the same Edge (launcher.rs app_return::observe).
pub mod edge_family;
// Core 2.0.0: Buy's cheapest official shop without an IsThereAnyDeal key.
pub mod cheapshark;
// Core 1.4.0: the game page (HowLongToBeat's page, DLC, launchers, ROM files, box art, save before close).
pub mod steam_dlc;
pub mod launch_skip;
// Core 2.0.0: "Launch through…" — a per-game program that starts a game instead of its own target.
pub mod launcher_override;
pub mod launcher_override_cmd;
pub mod rom_files;
pub mod boxart;
pub mod emu_save;
// Core 1.4.0, Music: podcasts, the next YouTube Music song made ready, YouTube's shared profile.
pub mod podcasts;
pub mod ytm_prefetch;
// Core 2.0.0, Music: Awesome Mix's playback engine, and Core's signed-in YouTube Music page as a go-between.
pub mod ytm_native;
pub mod ytm_page;
pub mod music_check; // Core 2.4.0: Settings › Health › Music, the self-check
pub mod music_library; // Core 2.4.0: the Music library saved on this PC (every page of every list)
pub mod ytm_player; // Core 2.4.0: YouTube Music's own player in Core's page is the one player (the owner's choice)
pub mod youtube_tv;
// Core 1.4.0: Settings › Streaming (Vibepollo) and stream mode.
pub mod vibepollo;
// Core 1.4.0: My sources, Gaming Mode kept on (emulator shortcuts live in emulators.rs, see core_hotkeys).
pub mod sources;
pub mod gaming_mode_keep;
// Core 1.4.0, system: Health, Backup expanded, rollback on a bad update, the Home Assistant bridge.
pub mod health;
pub mod backup;
pub mod rollback;
pub mod home_assistant;
pub mod ha_control; // Core 2.0.0: turn the player's own Home Assistant entities on and off from Core
// Core 1.4.0: capture, Media, picture in picture, voice in Search.
pub mod capture;
pub mod captures;
pub mod pip;
pub mod pip_youtube; // Core 3.4.0 (tour 6): a podcast's video in Core's signed-in YouTube page, inside the small window
pub mod duck_pending; // Core 3.4.0 (code check 54): a level lowered for an app that closed comes back when it does
pub mod web_cookies; // Core 3.4.0 (tour 5): cookie reads that never hold the main thread
pub mod voice;
// Core 2.0.0 (Mark II): Forge, the mod manager on every game's page (eternal/forge).
pub mod forge;
// Core 2.0.0 (Mark II): Core Control, virtual Xbox pads mapped through per-game profiles.
pub mod control;
// Core 2.0.0: the Windows desktop from Core, and Core back on top (show_desktop / restore_core; the Tools widget).
pub mod desktop;
pub mod screen_probe; // Core 2.1.0: what covers the bottom left after a restart (the white box)
pub mod exclusives; // Core 2.1.0: the store's Exclusives tab
pub mod store_lists; // Core 2.5.0: the one Store's Epic, GOG and Game Pass Coming soon lists
pub mod store_owned; // Core 2.5.0: what the Steam account owns now, for Buy's after-buy check
// Core 2.1.0: Quick Resume and enhanced sleep (suspend, resume, the refusal rules, room before a launch).
pub mod resume;
pub mod window_lookup;
pub mod steam_silent; // Core 2.2.0: Steam stays in the tray unless the player asks for it
pub mod bluetooth; // Core 2.2.0: the Bluetooth tile in Quick settings (Windows' own radio switch)
pub mod bluetooth_devices; // Core 2.3.0: the Bluetooth panel (paired devices, battery, connect and disconnect)
pub mod quick_tiles; // Core 2.3.0: Quick settings' Game Mode, Auto HDR, variable refresh and network tiles
pub mod power_guard; // Core 2.2.0: a warning before a restart or shutdown with a suspended game
pub mod app_close; // Core 2.3.0: Apps page, hold A on Close forces an app closed
pub mod shortcuts; // Core 2.3.0: View + a button over a game (the controls map's shortcuts); 3.0.0: Home + a button
pub mod home_keys; // Core 3.0.0: the one reader of Home, and Steam's and Game Bar's own Home buttons off
pub mod steam_remote; // Core 2.3.0: Steam downloads through Steam's Remote Downloads (Scarlett's way)
pub mod steam_web_read; // Core 2.3.0: two fixed Steam web pages read with Core's Steam sign-in
pub mod steam_types; // Core 2.3.0: Steam's own type per app (Game, Tool, Application) so tools stay out of Quick Resume
pub mod pads; // Core 2.4.0: which controller is this (one list, src/eternal/pads/kinds.json), Steam stand-in dedupe, [core:pads] lines
pub mod web_profiles; // Core 2.4.0: each sign-in and store window keeps its own browser storage
pub mod settings_recovery; // Core 2.4.0: a start on blank settings asks to restore, never starts fresh by itself
pub mod steam_check; // Core 2.4.0: the Downloads check, every step from this PC to Steam
pub mod steam_echo; // Core 2.4.x: Steam's Desktop layout copy of a Steam Controller press is dropped in Core's menus
pub mod mic; // Core 2.5.0: the controller's mic when plugged in, and the mic mute shortcut
pub mod tour_report; // Core 2.5.0: Save a tour report (one scrubbed zip in Documents\Core tour reports)
pub mod voice_capture; // Core 2.5.0: the mic for one held request (pre-roll, level, 30 s cap)
pub mod voice_model; // Core 2.5.0: Core's own ears (Parakeet on sherpa-onnx), the pinned model download
pub mod duck; // Core 2.5.0: other apps' sound drops while he talks and while Jarvis answers
pub mod gray_guard; // Core 3.0.0: a crashed page reloads or Core restarts (76); an empty Gaming Mode session is taken over (R2)
pub mod deal_sources; // Core 3.0.0 (L9): Steam's featured picks and CheapShark's top deals for the Deal of the day
pub mod ingame; // Core 3.0.0: Home + a stick in a game (emulator keys, the last 30 s clip, game mute, Lossless Scaling) and the dial
pub mod emu_launch; // Core 3.0.0: the small emulation fixes (real Wii Remote and Nunchuk, hardcore per game, startup screens)
pub mod pad_pictures; // Core 3.0.0: his own controller pictures, from the one packed file he picks (never in the download)
pub mod pad_check; // Core 3.0.0: Check a controller's saved results (into the tour report) and its rumble
pub mod wiimote_ext; // Core 3.0.0: the Nunchuk in Core's menus, "is a Nunchuk in" for the emulation side, the remote's buzz
pub mod display_probe; // Core 3.1.0 (A5): [core:display] lines at launch, hand-over and 5 s later (read only)
pub mod quiet_close; // Core 3.1.0 (QR1, H2): a suspended game's windows stay under Core while it closes; [core:over] probe
pub mod steam_desktop; // Core 3.1.0 (A6): Steam's Desktop layout kept quiet while Gaming Mode is on
pub mod steam_size; // Core 3.1.0 (L1): a Steam game's size before it downloads (appinfo.vdf, then Steam's public info)
pub mod steam_uninstall; // Core 3.1.0 (L2): Steam uninstalls in the background after Core's own confirm; its dialog only as fallback
pub mod site_window; // Core 3.1.0 (T2): a shop's Edge window followed as a window; Core forward the moment it closes
pub mod epic_steps; // Core 3.1.0 (A7): Epic sign-in steps (its own page for a step he must do), [core:epic] lines
pub mod lyrics; // Core 3.1.0 (U3): line-timed lyrics from LRCLIB, kept on disk
pub mod saves; // Core 3.1.0 (emulation item 1): saves that follow you, through RomM 5.5's save library
pub mod romm_pair; // Core 3.1.0 (item 15): pair with RomM by code; the token stays in Credential Manager
pub mod emu_keep; // Core 3.1.0 (item 11): the last emulator version kept, one press back, updates that wait for shared saves
pub mod ps2_card; // Core 3.1.0 (item 18): PCSX2's folder memory card, copied from his card (the card file kept untouched)
pub mod picture; // Core 3.1.0: emulation items 7, 19, 21 (pictures for the TV, run-ahead, black frames)
pub mod ps4; // Core 3.1.0: PS4 through shadPS4 ("Add PS4 to 3.1.0")
pub mod guitar; // Core 3.1.0: his CRKD Gibson guitar (Guitar Hero II in PCSX2, what Windows calls it, dial on 9)
pub mod mic_order; // Core 3.2.0: which mic Jarvis listens on (the clip-on, the DualSense, the usual mic; his pick wins)
pub mod home_lights; // Core 3.2.0 (board M32Lights): lights that follow the game; lights and scenes only
pub mod phone_send; // Core 3.2.0 (M32Phone): a clip or screenshot to his phone over the home Wi-Fi, by QR code
pub mod core_folders; // Core 3.2.0, his rule: "Nothing should ever be saved to OneDrive" (Core's own files in %LOCALAPPDATA%\Core)
pub mod steam_quiet; // Core 3.2.0 (P3, P4): Steam's overlay off, and the quiet moment for every change to Steam's files
pub mod shop_check; // Core 3.2.0 (T1): each shop's search address checked once per build; its home page where search is refused
pub mod mouse_mode; // Core 3.3.0 (T25MouseMode): the ring round the pointer, off when he leaves, on when a chosen game opens, hold Y
pub mod driver_removal; // Core 3.3.0: the virtual controller drivers can be taken out again (Settings › Controllers)
pub mod screen_choice; // Core 3.3.0 (T25Screen): the screen for Core and games, 15 s to keep it, back when the TV returns
pub mod download_queue; // Core 3.3.0 (T25Queue): one download line for every store, in his order
pub mod direct_downloads; // Core 3.3.0: his switch per store for Aster's direct downloads (Steam, Ubisoft), both off at first; one game tried first
pub mod direct_rules; // Core 3.3.0: the direct downloads' rules alone (the trial, a restart of Core, the kept sign-in's parts)
pub mod direct_jobs; // Core 3.3.0: direct Steam downloads across a restart of Core; Pause, Resume and Cancel act on them
pub mod store_switch; // Core 3.3.0: Ubisoft and EA, stores he doesn't use: off and hidden whole, a switch each
pub mod ubisoft_session; // Core 3.3.0: the Ubisoft sign-in in Windows' Credential Manager, never in user.json
pub mod install_places; // Core 3.3.0 (T25Install): the drives, their room and Steam's licence for the install sheet
pub mod store_saves; // Core 3.3.0 (T25CloudSave): a store game's save backups, the last five, and bringing one back
pub mod emu_own_saves; // Core 3.3.0: mGBA's and melonDS's saves beside the games: backup, move, sync
pub mod emu_save_folders; // Core 3.3.0: where an emulator's own settings say its saves are (backup, move, sync)
pub mod xemu_files; // Core 3.3.0: the files xemu can't start without: readiness, and the move from EmuDeck
pub mod emu_move; // Core 3.2.0 (tour E3/E5, board Tour31Cores): Core sets up every emulator itself, EmuDeck's saves copied first
pub mod xbox_friends; // Core 3.3.0: the Xbox page of Friends (read only) and its Game Bar row
pub mod xbox_messages; // Core 3.5.0 (tour 14, T34Xbox): Xbox messages behind a switch that starts off, sent only on his press
pub mod main_watch; // Core 3.3.0 (tour N1): where the main thread is stuck, a heartbeat, and holds over 1.5 s
pub mod home_guard; // Core 3.3.0 (tour N3): a Steam Controller trackpad never walks the Home + stick dial; Home held keeps touch and gyro from the game
pub mod two_screens; // Core 3.3.0 (S1-S3, R3): the second screen: which one is the TV, the lower screen, the watch
pub mod screen_controls; // Core 3.3.0 (R3, Tour32Screens): the TV and the monitor without a remote (webOS, DDC/CI)
pub mod two_screen_saves; // Core 3.3.0 (S1): a DS game's save across to melonDS and back
pub mod two_screen_games; // Core 3.3.0 (S1): DS, 3DS and Wii U on the TV and the monitor
pub mod dock; // Core 3.3.0 (S3, Tour32Dock): the dock on the monitor, and its frame-cost gate
pub mod dock_pad; // Core 3.4.0 (tour 12, M34Dock): a controller on the monitor drives the dock
pub mod parsec; // Core 3.4.0 (tour 37): Play together through Parsec
pub mod dated_log; // Core 3.4.0 (build notes): Core's dated log, on this PC only
pub mod second_open; // Core 3.3.0 (S2, Tour32Second): a game or a film opened on the monitor, Core on the TV
pub mod safe_files; // Core 3.4.0 (code check 1, 5, 60): files written through a temporary file and a rename, never in place
pub mod console_folder; // Core 3.4.0: a game folder made and linked for every console set up
pub mod emu_updates; // Core 3.4.0: the emulators Core manages never ask to update themselves
pub mod best_settings; // Core 3.4.0: the best emulator settings for each game, learnt on this PC and picked before Warp
pub mod scores; // Core 3.4.0 (M34Score, M34Wait): his teams' scores from BALLDONTLIE and Highlightly, each with his own key
pub mod simkl; // Core 3.4.0: Simkl, the bridge to Nuvio on the handhelds (connect by code, scrobble, saved places)
pub mod skip_preview; // Core 3.4.0 (drawing 24): preview pictures while skipping in a Stremio film
pub mod new_games; // Core 3.4.0 (drawings 1 to 9): Coming up, preloads, series, Workshop items, the Steam Frame, PC ports
pub mod game_keyboard; // Core 3.4.0 (M34Keys): Core's keyboard over a game, hold Home + Y (never with anti-cheat)
pub mod four_k; // Core 3.4.0 (M34FourK, M34FourKGames): 4K 120, the game's own settings file for the most played games
pub mod anticheat; // Core 3.5.0: the shared anti-cheat check (clear / no / unsure, with the reason) every feature asks
pub mod recycled; // Core 3.5.0 (drawing 51): what Core put in the Recycle Bin, named when emptying it
pub mod shop_window; // Core 3.4.0 (M34Browser): shops and key sites inside Core
pub mod sharper; // Core 3.4.0 (M34Sharper): Anime4K for Stremio, the YouTube HDR and Sharper trial
pub mod launcher_tv; // Core 3.4.0 (tour 10): a launcher that opens on the monitor goes to the TV, under the launch screen
pub mod disc_ids; // Core 3.5.0 (tour 29): GameCube and Wii disc IDs from .ciso and .gcz files
pub mod adult; // Core 3.5.0 (tour 2, drawing 61): adult games found, kept from friends (Steam, Discord, Xbox)
pub mod forza; // Core 4.0.0 (play, M40Gauges): Forza Horizon 6's Data Out, gauges straight to the monitor
pub mod missable; // Core 4.0.0 (play, M40Missable): RetroAchievements' missable marks and median unlock times
pub mod button_names; // Core 4.0.0 (play, M40Map): the game's names for its buttons, from Steam's layouts
pub mod ra_guides; // Core 4.0.0 (guide slice, M40Guide): RetroAchievements' guides, read and kept in Core's folder
pub mod monitor_room; // Core 4.0.0 (room slice, drawings 79, 80, 82): brightness steps, 60/120 Hz, sleep after downloads, YouTube night mode
pub mod sponsorblock; // Core 4.0.0 (M35Skip): sponsor reads skipped on Core's YouTube page (hash-prefix lookup)
pub mod youtube_lists; // Core 4.0.0 (M35YouTube): the YouTube page's lists, read from YouTube's own pages in Core's profile
pub mod youtube_page; // Core 4.0.0 (M35YouTube, M35Skip): Core's scripts in its YouTube page, one line each
pub mod lossless_room; // Core 4.0.0 (tour 18): Lossless Scaling's own program closed quietly for the direct way, or its shortcut beside it
pub mod hang_watch; // Core 4.0.0 (tour 27): every main-thread or page hold over 2 s, recorded for the tour report

/// GitHub repository the in-app updater (aster_update.rs) reads releases from.
pub const UPDATE_REPOSITORY: &str = "M2Eternity/Eternal-Core";


/// How long to beat: the site's search call when it answers, else its own search page in a hidden window
/// (1.4.0, hltb_page.rs), which keeps working when the call moves.
#[tauri::command]
async fn hltb_lookup(app: AppHandle, name: String, app_id: Option<u32>) -> Result<Option<hltb::HltbTimes>, String> {
    if name.trim().is_empty() || name.len() > 200 { return Ok(None); }
    let reason = match hltb::lookup(&name, app_id).await {
        Ok(found) => return Ok(found),
        Err(reason) => reason,
    };
    match hltb_page::lookup(&app, &name, app_id).await {
        Ok(found) => {
            // The page works and the call doesn't: the page answers for the next six hours.
            hltb::rest(std::time::Duration::from_secs(6 * 3600)).await;
            Ok(found)
        }
        Err(page) => {
            crate::log::warn(&format!("[core] hltb: {name}: neither the search call ({reason}) nor the page ({page}) answered"));
            Err(page)
        }
    }
}

#[tauri::command]
async fn steam_controller_state() -> steam_controller::ControllerState {
    tauri::async_runtime::spawn_blocking(steam_controller::state).await
        .unwrap_or(steam_controller::ControllerState { present: false, steam_running: false, sdl: false })
}

#[tauri::command]
async fn steam_controller_start_steam() -> Result<(), String> {
    // Core 3.3.0: it can wait a moment for Steam, so not on an async thread.
    tauri::async_runtime::spawn_blocking(steam_controller::start_steam).await.map_err(|error| error.to_string())?
}

/// Core 3.3.0: the signed-in account's Xbox friends, who's on and what they play. Read only; at most once every 45 s.
#[tauri::command]
async fn xbox_friends_read(app: AppHandle) -> xbox_friends::XboxFriends { xbox_friends::read(&app).await }

/// Core 3.3.0: Game Bar over what's in front, the way Win + G does. Only from his press on the Xbox page's last row.
#[tauri::command]
async fn xbox_game_bar_open() -> Result<(), String> { xbox_friends::open_game_bar().await }

/// Core 3.5.0 (tour 14): who wrote lately (friends only). The page asks only while "Xbox messages in Core" is on.
#[tauri::command]
async fn xbox_messages_inbox(app: AppHandle) -> xbox_messages::Inbox { xbox_messages::inbox(&app).await }

/// Core 3.5.0 (tour 14): one friend's conversation, by the page key.
#[tauri::command]
async fn xbox_messages_thread(app: AppHandle, key: String) -> xbox_messages::Thread { xbox_messages::thread(&app, &key).await }

/// Core 3.5.0 (tour 14): one message, only ever from his press; Sent only once it shows on Xbox.
#[tauri::command]
async fn xbox_messages_send(app: AppHandle, key: String, text: String) -> xbox_messages::Sent { xbox_messages::send(&app, &key, &text).await }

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
    store_window::signed_in(&app).await; // Core 3.3.0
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

/// Buy › Steam: the game's, DLC's or bundle's (`package`) page in Core's own store window (Core 2.5.0: never Big
/// Picture). Answers "window".
#[tauri::command]
async fn buy_on_steam(app: AppHandle, appid: u32, package: Option<u32>) -> Result<String, String> {
    if appid == 0 { return Err("Not a Steam game".into()); }
    buy::steam_store(app, appid, package).await.map(str::to_string)
}

/// Core 2.5.0: Xbox Buy, xbox.com's page in Core's own window (Edge if that can't open). Answers "window" or "edge".
#[tauri::command]
async fn buy_on_xbox(app: AppHandle, product: String) -> Result<String, String> {
    buy::xbox_store(app, product).await.map(str::to_string)
}

/// Core 2.5.0: which of these Steam ids (apps, packages) the account owns right now, and which apps are wishlisted, from
/// the store's own list. None when Core can't tell (never "not owned").
#[tauri::command]
async fn store_owned_now(app: AppHandle, apps: Vec<u32>, packages: Option<Vec<u32>>) -> Option<store_owned::OwnedNow> {
    store_owned::now(&app, apps, packages.unwrap_or_default()).await
}

/// Core 2.5.0: closes Core's Steam store window (the purchase shows as owned).
/// Core 3.4.0 (tour 3): async, the window closed off the main thread.
#[tauri::command]
async fn store_window_close(app: AppHandle, why: Option<String>) {
    let why: String = why.unwrap_or_default().chars().filter(|ch| ch.is_ascii_alphanumeric() || *ch == ' ').take(40).collect();
    let _ = tauri::async_runtime::spawn_blocking(move || store_window::close(&app, if why.is_empty() { "asked" } else { &why })).await;
}

/// Core 2.5.0: one list of the one Store's Epic, GOG or Game Pass pages (store_lists.rs).
#[tauri::command]
async fn store_rotation_list(store: String, list: String, country: Option<String>, language: Option<String>) -> store_lists::List {
    store_lists::list(&store, &list, country.as_deref().unwrap_or("US"), language.as_deref().unwrap_or("en-us")).await
}

/// Buy › the cheapest store ("store") or the key site ("keys"), in an Edge app window; `name` is the shop Buy showed,
/// `title` the game's name (for the shop's search page when Core has no direct link; Core 2.0.0).
#[tauri::command]
async fn buy_at_shop(app: AppHandle, appid: u32, shop: String, name: Option<String>, title: Option<String>, price: Option<String>, cut: Option<u32>) -> Result<(), String> {
    let shop = buy::Shop::parse(&shop).ok_or("Unknown shop")?;
    buy::open_shop(app, appid, shop, name, title, price, cut).await // Core 3.4.0: the price for Core's top line; 4.0.0: its cut too
}

/// Steam's "Activate a product" in Core's own store window, with the key filled in when there is one. The key is
/// never kept or logged.
#[tauri::command]
async fn steam_activate_product(app: AppHandle, key: Option<String>) -> Result<(), String> {
    store_window::signed_in(&app).await; // Core 3.3.0
    buy::activate(&app, key)
}

/// Core 2.1.0: the store's Exclusives tab, each section with the games Steam doesn't sell (exclusives.rs).
#[tauri::command]
async fn store_exclusives(country: Option<String>) -> Vec<exclusives::Section> {
    exclusives::sections(country.as_deref().unwrap_or("US")).await
}

/// Core 2.1.0: for each title (PC Game Pass's), whether Steam doesn't sell it (unsure counts as no).
#[tauri::command]
async fn store_not_on_steam(titles: Vec<String>) -> Vec<bool> {
    exclusives::not_on_steam(titles.into_iter().map(|title| title.chars().take(160).collect()).collect()).await
}

/// Core 2.1.0: an Exclusives game's page on its own store, in Core's Edge app window.
#[tauri::command]
async fn store_open_exclusive(app: AppHandle, url: String, store: String) -> Result<(), String> {
    exclusives::open(app, url, store).await
}

/// Core 1.4.0: whether Steam lists the game as owned now (after a Buy). None when Core can't tell.
#[tauri::command]
async fn steam_owns(app: AppHandle, appid: u32) -> Option<bool> {
    if appid == 0 { return None; }
    library_watch::owns(&app, appid).await
}

/// Core 1.4.0: downloads started outside Core (Big Picture) get their row in Activities, from now on every 15 s.
#[tauri::command]
async fn steam_follow_downloads(app: AppHandle) -> Vec<String> {
    tauri::async_runtime::spawn_blocking(move || library_watch::watch_downloads(&app)).await.unwrap_or_default()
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
    if name == scores::NBA_KEY || name == scores::NFL_KEY { scores::forget(&name); } // Core 3.4.0: a new key asks at once
    Ok(())
}

/// Which of Core's secrets are set.
#[tauri::command]
async fn secret_status() -> Vec<String> {
    vault::NAMES.iter().filter(|name| vault::get(name).is_some()).map(|name| name.to_string())
        // Core 3.1.0: whether a RomM pairing token is kept (its value never leaves Rust).
        .chain(vault::get_held(romm_pair::TOKEN).map(|_| romm_pair::TOKEN.to_string())).collect()
}

/// Core 3.3.0: the choices of the Cemu graphics packs that are on for a game (cemu_choices.rs), and one of them set.
#[tauri::command]
async fn emu_cemu_choices(app: AppHandle, id: String) -> Result<Vec<crate::emulators::emulation_textures::core_cemu::Choice>, String> {
    crate::emulators::emulation_textures::core_cemu::read(&app, &id).await
}

/// Core 3.3.0: what "Get the newest game patches now" brought up to date, by emulator.
#[derive(serde::Serialize, Default)]
struct PatchesNow { done: Vec<&'static str>, failed: Vec<&'static str> }

/// Core 3.3.0, Settings › Emulation: the newest patch lists for Core's own PCSX2, RPCS3 and Xenia, at his press. Nothing in
/// them is turned on.
#[tauri::command]
async fn emu_patches_now(app: AppHandle) -> PatchesNow {
    let root = crate::emulator_portable::directory();
    let mut out = PatchesNow::default();
    if root.join("pcsx2").join("resources").join("patches.zip").is_file() {
        match crate::widescreen_patches::widescreen_patches_download(app).await {
            Ok(_) => out.done.push("PCSX2"),
            Err(error) => { crate::log::warn(&format!("[core:emu] PCSX2's patches: {error}")); out.failed.push("PCSX2"); }
        }
    }
    if root.join("rpcs3").join("rpcs3.exe").is_file() {
        match crate::rpcs3_patches::refresh(root.join("rpcs3")).await {
            Ok(_) => out.done.push("RPCS3"),
            Err(error) => { crate::log::warn(&format!("[core:emu] RPCS3's patches: {error}")); out.failed.push("RPCS3"); }
        }
    }
    if root.join("xenia").join("xenia_canary.exe").is_file() {
        crate::emulator_portable::xenia_patches::provide_when_opened().await;
        let there = std::fs::read_dir(root.join("xenia").join("patches")).is_ok_and(|mut entries| entries.next().is_some());
        if there { out.done.push("Xenia"); } else { out.failed.push("Xenia"); }
    }
    crate::log::info(&format!("[core:emu] game patches at his press: {} up to date, {} not", out.done.join(", "), out.failed.join(", ")));
    out
}

#[tauri::command]
async fn emu_cemu_choose(app: AppHandle, id: String, key: String, category: String, value: String) -> Result<(), String> {
    crate::emulators::emulation_textures::core_cemu::choose(&app, &id, key, category, value).await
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
fn romm_clear_finished(ids: Option<Vec<u64>>) { romm::clear_finished(ids.as_deref()) }

/// Core 3.1.0 (item 4): each console's state for Settings › Emulation's Consoles rows.
#[tauri::command]
async fn emulation_readiness(app: AppHandle, consoles: Vec<String>) -> Vec<readiness::ConsoleReady> {
    readiness::consoles(&app, consoles).await
}

/// Core 3.1.0 (item 4): what the game page's Play button says before a press.
#[tauri::command]
async fn emulation_play_check(app: AppHandle, id: String) -> readiness::PlayCheck {
    readiness::play_check(&app, &id).await
}

/// Core 4.0.0 (his 29 Dec "Xbox 360 games are showing up as play instead of install"): the emulated games whose file is gone
/// while their console's folder is there leave the library, hours and pictures kept (emulators.rs core_rom_gone). `id`: one
/// game (its page opened or Play pressed); none: every emulated game. Answers the ids it took out, without "custom:".
#[tauri::command]
async fn emulation_file_gone(app: AppHandle, id: Option<String>) -> Vec<String> {
    let only = id.map(|id| id.strip_prefix("custom:").unwrap_or(&id).to_owned());
    crate::emulators::core_rom_gone::park_gone(&app, only.as_deref()).await
}

/// Core 3.1.0 (item 4): the console's BIOS files from his RomM, one press.
#[tauri::command]
async fn romm_fetch_bios(app: AppHandle, address: String, console: String) -> Result<romm_bios::BiosFetch, String> {
    romm_bios::fetch(app, address, console).await
}

/// Core 3.1.0 (item 10): the running game's discs, for Change disc.
#[tauri::command]
async fn disc_state(app: AppHandle, id: String) -> Option<disc_change::DiscState> {
    tauri::async_runtime::spawn_blocking(move || disc_change::state(&app, &id)).await.ok().flatten()
}

/// Core 3.1.0 (item 10): the next disc in, or the disc he chose in Activities (board M31Disc).
#[tauri::command]
async fn disc_next(app: AppHandle, id: String, disc: Option<usize>) -> Result<disc_change::DiscState, String> {
    tauri::async_runtime::spawn_blocking(move || disc_change::change(&app, &id, disc)).await.map_err(|error| error.to_string())?
}

/// Core 3.1.0 (board M31Console): his own RomM collections, for the From RomM chips on a console's page.
#[tauri::command]
async fn romm_collections(address: String) -> Result<Vec<romm::Collection>, String> {
    romm::collections(&address).await
}

/// Core 1.2.0 Live TV: the channels and the guide's state (src/eternal/livetv.rs).
#[tauri::command]
async fn livetv_load(refresh: Option<bool>) -> livetv::Status {
    livetv::load(refresh.unwrap_or(false)).await
}

#[tauri::command]
fn livetv_programmes(keys: Vec<String>, from: i64, to: i64) -> std::collections::HashMap<String, Vec<livetv::Programme>> {
    livetv::programmes(&keys, from, to)
}

/// Core 3.4.0 (M34Groups): the channel groups he turned off ("<provider>|<group>") and the channels that always stay.
#[tauri::command]
fn livetv_keep(off: Vec<String>, keep: Vec<String>) { livetv::set_keep(off, keep); }

/// Core 3.4.0 (M34Steady): the TV at 100 Hz (or 50) for a channel at 50 frames a second; the refresh it runs at, if changed.
#[tauri::command]
async fn livetv_hz(fps: f64) -> Option<u32> {
    tauri::async_runtime::spawn_blocking(move || livetv::hz::match_channel(fps)).await.ok().flatten()
}

/// Core 3.4.0 (M34Steady): the TV back to its own refresh rate when the channel stops.
#[tauri::command]
async fn livetv_hz_restore() { let _ = tauri::async_runtime::spawn_blocking(livetv::hz::restore).await; }

/// Core 3.4.0 (M34Score): a league's games around now ("nba" or "nfl"), with his own key; `offset` is US Eastern's from UTC.
#[tauri::command]
async fn scores_games(league: String, offset: i64) -> scores::Reply { scores::games(&league, offset).await }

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

/// Core 3.5.0 (N0683): async, since cancel and delete now move the download's folder to the Recycle Bin (and wait for the
/// stopped download to let go of its file), which must never block the main thread.
#[tauri::command]
async fn direct_download_action(id: String, action: String) -> Result<(), String> {
    tauri::async_runtime::spawn_blocking(move || direct_download::act(&id, &action)).await
        .map_err(|_| "The download couldn't be changed".to_owned())?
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

/// Core 3.4.0 (build notes): lines for Core's dated log, and the starting totals once.
#[tauri::command]
async fn dated_log_add(entries: Vec<dated_log::Entry>) -> Result<usize, String> {
    tauri::async_runtime::spawn_blocking(move || dated_log::add(&entries)).await.map_err(|_| "The dated log couldn't be written".to_owned())?
}

#[tauri::command]
async fn dated_log_starts(totals: serde_json::Value) -> Result<bool, String> {
    tauri::async_runtime::spawn_blocking(move || dated_log::starts(&totals)).await.map_err(|_| "The starting totals couldn't be saved".to_owned())?
}

/// Core 3.4.0 (tour 37): Parsec for friends joining his games: hosting, invite, accept.
#[tauri::command]
async fn parsec_state() -> parsec::ParsecState {
    tauri::async_runtime::spawn_blocking(parsec::state).await.unwrap_or_default()
}

#[tauri::command]
async fn parsec_set_hosting(on: bool, game_running: bool) -> Result<parsec::ParsecState, String> {
    tauri::async_runtime::spawn_blocking(move || parsec::set_hosting(on, game_running)).await.map_err(|_| "Parsec didn't answer".to_owned())?
}

#[tauri::command]
async fn parsec_open() -> Result<(), String> {
    tauri::async_runtime::spawn_blocking(parsec::open).await.map_err(|_| "Parsec didn't open".to_owned())?
}

#[tauri::command]
async fn parsec_accept() -> Result<(), String> {
    tauri::async_runtime::spawn_blocking(parsec::accept).await.map_err(|_| "Windows didn't take the keys".to_owned())?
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

/// Core 2.0.0: puts the Windows desktop in front (Gaming Mode releases the screen; Desktop Mode minimises Core).
/// Answers whether anything changed.
#[tauri::command]
async fn desktop_show(app: AppHandle) -> Result<bool, String> {
    tauri::async_runtime::spawn_blocking(move || desktop::show(&app))
        .await.map_err(|error| error.to_string())?
}

/// Core 2.0.0: brings Core back in front (Gaming Mode takes the screen again; Desktop Mode un-minimises and
/// focuses the main window). Answers whether anything changed.
#[tauri::command]
async fn desktop_restore(app: AppHandle) -> Result<bool, String> {
    tauri::async_runtime::spawn_blocking(move || desktop::restore(&app))
        .await.map_err(|error| error.to_string())?
}

/// The Retro Games Club's picks, from its free API (read every 15 minutes at most, kept on disk).
#[tauri::command]
async fn club_feed(app: AppHandle, force: Option<bool>) -> club::Feed {
    club::feed_now(&app, force.unwrap_or(false)).await
}

/// The club's public pages (leaderboard, Hall of Fame, reviews, nominations, the member's own page), hourly at most.
#[tauri::command]
async fn club_site(app: AppHandle, name: Option<String>, force: Option<bool>) -> club::Site {
    club::site_now(&app, name, force.unwrap_or(false)).await
}

// Core 1.2.0, devices: the Wii Remote on a DolphinBar, Steam's switches, Lossless Scaling, the Radeon driver.

#[tauri::command]
fn wiimote_enable(app: AppHandle, enabled: bool) { wiimote::set_enabled(&app, enabled); }

#[tauri::command]
fn wiimote_status() -> wiimote::State { wiimote::state() } // Core 2.4.0: with one entry per remote on the DolphinBar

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

/// Core 3.5.0 (his 3.4.0 tour, item 31): the newest driver for the graphics card, AMD's page first, Windows Update after.
#[tauri::command]
async fn amd_driver_newest() -> Option<amd_driver::Newest> {
    let driver = tauri::async_runtime::spawn_blocking(amd_driver::installed).await.ok().flatten()?;
    Some(amd_driver::newest(&driver).await)
}

/// The program whose window is in front when Core's animations should rest (a tracked game), or None.
#[tauri::command]
async fn animation_hold() -> Option<hold::InFront> {
    tauri::async_runtime::spawn_blocking(hold::game_in_front).await.unwrap_or(None)
}

// Core 1.3.0 (Steam, Library and game page).

/// A Steam download started out of sight (eternal/steam_install.rs).
#[tauri::command]
async fn steam_install_background(app: AppHandle, id: String, name: String) -> steam_install::Outcome {
    steam_install::install(&app, &id, &name.chars().take(120).collect::<String>()).await
}

/// Core 2.2.0: A on "Steam needs you": Steam comes forward for this press only ("shown", "opened", "failed").
#[tauri::command]
fn steam_install_open(id: String) -> &'static str { steam_install::open_for_player(&id) }

/// Core 3.3.0: Steam's Downloads page (Manage in Steam, and the hand-off when Steam can't be driven). Aster 1.1 dropped its
/// own `open_steam_downloads`.
#[tauri::command]
async fn steam_downloads_open(app: AppHandle) -> Result<(), String> {
    crate::launcher::open_external_window(app, "steam://open/downloads".into()).await
}

/// Core 3.3.0: the download line, first to last, and what waits for Steam to be free (eternal/download_queue.rs).
#[tauri::command]
fn download_queue_state() -> download_queue::Snapshot { download_queue::snapshot() }

/// A press in the queue: "now", "up", "down", "pause" or "resume".
#[tauri::command]
fn download_queue_act(id: String, action: String) -> Result<(), String> { download_queue::act(&id, &action) }

/// Core 2.0.0: a Steam download started in its own task; answers at once (accepted, off or failed) and reports each
/// step as `core-steam-install` (eternal/steam_install.rs).
#[tauri::command]
async fn steam_install_begin(app: AppHandle, id: String, name: String, place: Option<String>) -> &'static str {
    // Core 3.3.0: `place`, the Steam library picked on the install sheet; without one, a Retry keeps the one picked before.
    let name = name.chars().take(120).collect::<String>();
    match place { Some(place) => steam_install::begin_in(&app, &id, &name, Some(&place)), None => steam_install::begin(&app, &id, &name) }
}

/// Which of these Steam apps support VR, and which need a headset, as Steam's store says (eternal/vr.rs).
#[tauri::command]
async fn steam_vr_support(ids: Vec<u32>) -> Result<vr::Support, String> {
    vr::supported(&ids).await
}

/// RetroAchievements' hardcore unlocks and shares of players for a game's last read list (eternal/retro.rs).
#[tauri::command]
fn retro_extras(id: String) -> Option<retro::Extras> { retro::extras(&id) }

// Core 1.4.0 (motion): Warp's close, launchers after a game, the LG TV.

/// Warp covers a closing game: a short grace, and a "Quit?" dialog ends it at once (eternal/warp.rs).
#[tauri::command]
fn warp_settings(skip_prompts: bool) { warp::set_skip_prompts(skip_prompts); }

/// A game launch begins: which launchers are open already.
#[tauri::command]
async fn launchers_mark(fresh: bool) { let _ = tauri::async_runtime::spawn_blocking(move || warp::mark(fresh)).await; }

/// A game ended: close the launchers that came up for it, unless they're downloading.
#[tauri::command]
fn launchers_after_game(others_running: bool) { warp::after_game(others_running); }

/// webOS TVs on the network (eternal/lgtv.rs).
#[tauri::command]
async fn lgtv_discover() -> Vec<lgtv::Found> {
    tauri::async_runtime::spawn_blocking(lgtv::discover).await.unwrap_or_default()
}

/// Pairs with the TV: its prompt shows on the TV. The key stays in Credential Manager.
#[tauri::command]
async fn lgtv_pair(address: String) -> lgtv::Outcome {
    tauri::async_runtime::spawn_blocking(move || lgtv::pair(&address)).await.unwrap_or_default()
}

#[tauri::command]
fn lgtv_status() -> bool { lgtv::paired() }

#[tauri::command]
fn lgtv_forget() -> Result<(), String> { lgtv::forget() }

/// The TV comes on and shows Core (start and wake), unless it's on showing something else.
#[tauri::command]
async fn lgtv_wake(tv: lgtv::Tv, seconds: Option<u64>) -> lgtv::Outcome {
    // Core 3.3.0 (R1): 2 minutes after start and after a Windows resume; 20 s otherwise.
    tauri::async_runtime::spawn_blocking(move || lgtv::wake_for(&tv, seconds.unwrap_or(lgtv::WAKE_DEFAULT_S))).await.unwrap_or_default()
}

/// Core sleeps the PC: the TV turns off, only while it shows Core.
#[tauri::command]
async fn lgtv_sleep(tv: lgtv::Tv) -> lgtv::Outcome {
    tauri::async_runtime::spawn_blocking(move || lgtv::sleep(&tv)).await.unwrap_or_default()
}

#[tauri::command]
async fn lgtv_switch(tv: lgtv::Tv) -> lgtv::Outcome {
    tauri::async_runtime::spawn_blocking(move || lgtv::switch_now(&tv)).await.unwrap_or_default()
}

#[tauri::command]
async fn lgtv_turn_on(tv: lgtv::Tv) -> lgtv::Outcome {
    tauri::async_runtime::spawn_blocking(move || lgtv::turn_on(&tv)).await.unwrap_or_default()
}

// Core 1.4.0 (the Control Center).

/// Whether frame rates can be read (eternal/presentmon.rs).
#[tauri::command]
async fn fps_status() -> presentmon::Status { presentmon::status() }

/// Fetches PresentMon and asks Windows, once, to let this account read frame times.
#[tauri::command]
async fn fps_setup() -> Result<presentmon::Status, String> { presentmon::setup().await }

/// The frame rate of the game in front; asking keeps the capture running for a few seconds.
#[tauri::command]
async fn fps_reading() -> Option<presentmon::Reading> {
    tauri::async_runtime::spawn_blocking(presentmon::reading).await.ok().flatten()
}

/// The performance overlay over games: pinned or not, its level and look (eternal/perf_overlay.rs).
#[tauri::command]
async fn perf_overlay_set(app: AppHandle, options: perf_overlay::Options) {
    perf_overlay::set(&app, options);
}

#[tauri::command]
async fn opti_state(app: AppHandle, game: String) -> optiscaler::State {
    tauri::async_runtime::spawn_blocking(move || optiscaler::state(&app, &game)).await.unwrap_or_default()
}

#[tauri::command]
async fn opti_install(app: AppHandle, game: String) -> Result<optiscaler::State, String> {
    optiscaler::install(&app, &game).await
}

#[tauri::command]
async fn opti_remove(app: AppHandle, game: String) -> Result<optiscaler::State, String> {
    tauri::async_runtime::spawn_blocking(move || optiscaler::remove(&app, &game)).await.map_err(|error| error.to_string())?
}

#[tauri::command]
async fn opti_configure(app: AppHandle, game: String, choice: optiscaler::Choice) -> Result<(), String> {
    tauri::async_runtime::spawn_blocking(move || optiscaler::configure(&app, &game, &choice)).await.map_err(|error| error.to_string())?
}

/// Saves Lossless Scaling's settings for a game as its own profile (eternal/lossless_profile.rs).
#[tauri::command]
async fn lossless_profile_save(app: AppHandle, game: String, name: String, choice: lossless_profile::Choice) -> Result<lossless_profile::Saved, String> {
    tauri::async_runtime::spawn_blocking(move || {
        let exe = optiscaler::program_of(&app, &game).and_then(|path| path.file_name().map(|name| name.to_string_lossy().into_owned()))
            .ok_or("Core can't find this game's program")?;
        lossless_profile::save(&name, &exe, &choice)
    }).await.map_err(|error| error.to_string())?
}

/// Steam's controller layout page for a game (Steam Input), in Steam.
#[tauri::command]
async fn steam_input_open(appid: u32) -> Result<(), String> {
    if appid == 0 { return Err("Not a Steam game".into()); }
    crate::launcher::open_external(&format!("steam://controllerconfig/{appid}"))
}

/// Core 4.0.0: the names of walkthrough videos Core already knows (YouTube's oEmbed; no page is read any more).
#[tauri::command]
async fn guide_videos(ids: Vec<String>) -> Result<Vec<guides::Video>, String> { guides::videos(&ids).await }

#[tauri::command]
async fn guide_list(appid: u32) -> Result<Vec<guides::Guide>, String> { guides::list(appid).await }

#[tauri::command]
async fn guide_read(id: String) -> Result<guides::GuideText, String> { guides::read(&id).await }

/// Core 4.0.0 (M40Guide): one RetroAchievements guide page (Markdown), from Core's copy or GitHub.
#[tauri::command]
async fn ra_guide_page(name: String, refresh: Option<bool>) -> Result<ra_guides::RaPage, String> { ra_guides::page(&name, refresh.unwrap_or(false)).await }

/// Core 4.0.0 (M40Map): the game's own manual on his RomM server, if it has one (read only).
#[tauri::command]
async fn guide_manual(app: AppHandle, game_id: String, address: String) -> Result<Option<guides::Manual>, String> {
    guides::manual(&app, &game_id, &address).await
}

/// Core 4.0.0 (M40Map): one page of that manual as a picture in Core's folder.
#[tauri::command]
async fn guide_manual_page(app: AppHandle, rom: u64, page: u32, width: u32) -> Result<String, String> {
    guides::manual_page(&app, rom, page, width).await
}
// Core 1.4.0, the game page (src/eternal/game).

/// A game's DLC: every one Steam's store lists, with what the player owns and has on from Steam itself.
#[tauri::command]
async fn steam_dlc_list(app: AppHandle, appid: u32, country: Option<String>) -> Result<steam_dlc::DlcList, String> {
    if appid == 0 { return Err("Not a Steam game".into()); }
    steam_dlc::list(&app, appid, country.as_deref().unwrap_or("US")).await
}

/// Turns an owned DLC on or off through Steam ("ok", "dialog", "off", "unreachable").
#[tauri::command]
async fn steam_dlc_switch(appid: u32, dlc: u32, enabled: bool) -> &'static str {
    if appid == 0 || dlc == 0 { return "unreachable"; }
    steam_dlc::switch(appid, dlc, enabled).await
}

/// Cancel on a downloading Steam game: out of Steam's queue, and Core stops following it.
#[tauri::command]
async fn steam_download_cancel(app: AppHandle, id: String) -> &'static str {
    // Core 2.3.0: only a download Core started for a game that wasn't installed is removed; the rest leave the queue.
    // Core 2.4.0: answers "never", "removed", "kept" or "unknown" (eternal/steam_install.rs cancel).
    steam_install::cancel(&app, &id).await
}

/// Game settings › Controller layout: Steam Input's layout screen for the game.
#[tauri::command]
fn steam_controller_layout(appid: u32) -> Result<(), String> {
    if appid == 0 { return Err("Not a Steam game".into()); }
    steam_dlc::controller_layout(appid)
}

/// Core 2.0.0: the launch-through choice saved for a game, if any (`settings.aster.eternal.gameLaunchers`).
/// Read at launch by eternal/launcher_override.rs, listed by the Game settings page.
pub(crate) fn launcher_override_value(settings: &crate::store::Settings, id: &str) -> Option<launcher_override::Override> {
    let value = settings.aster.as_ref()?.get("eternal")?.get("gameLaunchers")?.get(id)?.clone();
    let choice: launcher_override::Override = serde_json::from_value(value).ok()?;
    (!choice.program.trim().is_empty()).then_some(choice)
}

#[derive(serde::Serialize)]
struct LauncherSkip { known: bool, how: Option<&'static str> }

/// Whether Core knows how to skip this game's launcher (Game settings shows the switch only then).
#[tauri::command]
fn launch_skip_known(app: AppHandle, id: String) -> LauncherSkip {
    use tauri::Manager;
    let state = app.state::<crate::store::AppState>();
    let how = crate::find_game(&state, &id).as_ref().and_then(launch_skip::known);
    LauncherSkip { known: how.is_some(), how }
}

/// Core 3.3.0: his press on "open Steam's window", where the background couldn't uninstall a Steam game (steam_uninstall.rs).
#[tauri::command]
fn steam_uninstall_window(app: AppHandle, id: String) -> Result<(), String> {
    use tauri::Manager;
    let game = crate::find_game(&app.state::<crate::store::AppState>(), &id).filter(|game| game.source == "steam").ok_or("Not a Steam game")?;
    steam_uninstall::in_steams_window(&app, &game);
    Ok(())
}

/// A ROM's Uninstall: its files to the Recycle Bin (never deleted outright).
#[tauri::command]
async fn rom_to_recycle_bin(paths: Vec<String>) -> Result<usize, String> {
    tauri::async_runtime::spawn_blocking(move || rom_files::recycle(&paths)).await.map_err(|error| error.to_string())?
}

/// Box art option 2: clean portrait art for a game on a console (SteamGridDB, the player's own key).
#[tauri::command]
async fn boxart_clean(app: AppHandle, title: String, console: String) -> Result<Option<String>, String> {
    if title.trim().is_empty() || title.chars().count() > 180 || console.len() > 24 { return Ok(None); }
    boxart::clean(&app, title.trim(), &console).await
}

/// Settings › Emulation › Box art region ("na", "eu", "jp", "world"), read by the next library scan.
#[tauri::command]
fn boxart_region_set(region: String) -> Result<(), String> { boxart::set_region(&region) }

/// Core 2.0.0: the real console banners cropped so far (console → PNG), and the missing ones started in the background
/// (`core-banners` when they're ready; eternal/boxart.rs).
#[tauri::command]
fn boxart_banners(app: AppHandle) -> std::collections::HashMap<String, String> {
    boxart::ensure_banners(&app);
    boxart::banners_ready(&app)
}

/// Core 2.0.0: covers, backgrounds and logos for many catalog games in one pass (RomM titles at sync; eternal/boxart.rs).
#[tauri::command]
async fn catalog_art(items: Vec<(String, u64)>) -> Result<Vec<boxart::CatalogArt>, String> {
    boxart::catalog_art(items).await
}

/// Core 2.1.0: a catalog game's page facts from the catalog kept on this PC (a RomM server game's page before it's
/// installed; eternal/boxart.rs).
#[tauri::command]
async fn catalog_details(console: String, id: u64) -> Option<boxart::CatalogDetails> {
    if id == 0 || console.len() > 24 { return None; }
    boxart::catalog_details(&console, id).await
}

/// Save before close: a save state from the running emulator, before Core closes it.
#[tauri::command]
async fn emulator_save_state(app: AppHandle) -> emu_save::Saved {
    tauri::async_runtime::spawn_blocking(move || emu_save::save_now(&app)).await
        .unwrap_or(emu_save::Saved { state: "failed", emulator: None })
}

/// Music › Podcasts: shows matching some words, from Apple's public podcast directory.
#[tauri::command]
async fn podcast_search(term: String) -> Result<Vec<podcasts::Show>, String> { podcasts::search(&term).await }

/// Music › Podcasts: a show's feed and its newest episodes.
#[tauri::command]
async fn podcast_feed(url: String) -> Result<podcasts::Feed, String> {
    if url.len() > 2048 { return Err("That feed can't be read".into()); }
    podcasts::feed(&url).await
}

// Core 1.4.0: Settings › Streaming (eternal/vibepollo.rs). The port is the host page's on this PC; nothing else is reached.

#[tauri::command]
async fn vibepollo_state() -> vibepollo::HostState {
    tauri::async_runtime::spawn_blocking(vibepollo::state).await.unwrap_or_default()
}

#[tauri::command]
async fn vibepollo_service(on: bool) -> Result<(), String> {
    tauri::async_runtime::spawn_blocking(move || vibepollo::set_running(on)).await.map_err(|error| error.to_string())?
}

#[tauri::command]
async fn vibepollo_read(what: String, port: Option<u16>) -> Result<serde_json::Value, String> { vibepollo::read(port, &what).await }

#[tauri::command]
async fn vibepollo_configure(changes: serde_json::Map<String, serde_json::Value>, port: Option<u16>) -> Result<(), String> {
    vibepollo::configure(port, changes).await
}

#[tauri::command]
async fn vibepollo_add_apps(apps: Vec<vibepollo::NewApp>, port: Option<u16>) -> Result<u32, String> { vibepollo::add_apps(port, apps).await }

#[tauri::command]
async fn vibepollo_pair(pin: String, name: String, port: Option<u16>) -> Result<(), String> { vibepollo::pair(port, &pin, &name).await }

#[tauri::command]
async fn vibepollo_restart(port: Option<u16>) -> Result<(), String> { vibepollo::restart(port).await }

/// Stream mode: mutes the TV's outputs while a stream is on, and puts back only those it muted.
#[tauri::command]
async fn stream_mute_outputs(ids: Vec<String>, mute: bool) -> Vec<String> {
    tauri::async_runtime::spawn_blocking(move || vibepollo::mute_outputs(&ids, mute)).await.unwrap_or_default()
}

// Core 1.4.0, the Emulation slice: the Wii Remote's pointer, emulator shortcuts and Core's in-game menu, My sources.

#[tauri::command]
fn wiimote_pointer(enabled: bool) { wiimote::set_pointer(enabled); }

/// The one shortcut scheme in every emulator set up in Aster: written (`apply`) or only checked.
#[tauri::command]
async fn emulator_hotkeys(app: AppHandle, apply: Option<bool>) -> Vec<crate::emulators::core_hotkeys::Status> {
    tauri::async_runtime::spawn_blocking(move || crate::emulators::core_hotkeys::apply(&app, apply.unwrap_or(false))).await.unwrap_or_default()
}

/// A row of Core's in-game menu (save, load, next, previous, fastForward, rewind, screenshot) for the emulator in front.
#[tauri::command]
async fn emulator_action(app: AppHandle, action: String) -> Result<Option<String>, String> {
    tauri::async_runtime::spawn_blocking(move || crate::emulators::core_hotkeys::action(&app, &action).map(|notice| notice.map(str::to_owned))).await
        .map_err(|_| "The emulator didn't answer".to_owned())?
}

#[tauri::command]
fn sources_list() -> Vec<sources::Source> { sources::list() }

#[tauri::command]
async fn sources_test(address: String) -> Result<sources::Tested, String> {
    if address.len() > 2048 { return Err("That address is too long".into()); }
    sources::test(&address).await
}

#[tauri::command]
async fn sources_add(name: String, address: String) -> Result<sources::Source, String> {
    if address.len() > 2048 { return Err("That address is too long".into()); }
    sources::add(&name, &address).await
}

#[tauri::command]
fn sources_remove(id: String) { sources::remove(&id); }

#[tauri::command]
async fn sources_search(query: String) -> Vec<sources::Entry> {
    sources::search(&query.chars().take(80).collect::<String>()).await
}

#[derive(serde::Serialize)]
#[serde(rename_all = "camelCase")]
struct SourceFetch { id: String, missing: Option<romm::Missing> }

/// A file from one of his sources: queued, or what the console's emulator lacks. `romm`: also send it there.
#[tauri::command]
async fn sources_fetch(app: AppHandle, source: String, path: String, romm: Option<String>) -> Result<SourceFetch, String> {
    let (id, missing) = sources::fetch(app, source, path, romm.filter(|address| !address.trim().is_empty())).await?;
    Ok(SourceFetch { id, missing })
}

#[tauri::command]
fn sources_jobs() -> Vec<sources::Job> { sources::jobs() }

#[tauri::command]
fn sources_cancel(id: String) { sources::cancel(&id); }

#[tauri::command]
fn sources_clear_finished(id: Option<String>) { sources::clear_finished(id.as_deref()); }

// Core 1.4.0, system (health.rs, backup.rs, rollback.rs, home_assistant.rs).

/// At start, before Aster reads its settings (one line in lib.rs's setup): a bad update rolls back, missing settings
/// come back from Core's last copy, and a new version gets a restore point.
pub fn before_load(dir: &std::path::Path, version: &str) {
    rollback::on_start(version);
    backup::before_load(dir, version);
    web_profiles::note_steam_moved(dir); // Core 2.4.0: one more Steam sign-in, said once
}

#[tauri::command]
async fn health_system() -> health::SystemHealth { health::check().await }

#[tauri::command]
async fn health_fix(id: String) -> Result<(), String> { health::fix(&id).await }

#[tauri::command]
async fn backup_list(folder: String) -> backup::Listing {
    tauri::async_runtime::spawn_blocking(move || backup::list(&folder)).await.unwrap_or_default()
}

#[tauri::command]
async fn backup_create(app: AppHandle, request: backup::Request) -> Result<backup::Point, String> { backup::create(app, request).await }

#[tauri::command]
async fn backup_restore_settings(app: AppHandle, folder: String, id: String) -> Result<(), String> {
    backup::restore_settings(app, folder, id).await
}

#[tauri::command]
async fn backup_restore_saves(app: AppHandle, folder: String, id: String, item: String, emulators: Vec<backup::EmulatorPlace>) -> Result<(), String> {
    backup::restore_saves(app, folder, id, item, emulators).await
}

/// What happened while nobody watched (settings restored at start, an update rolled back), once.
#[tauri::command]
fn backup_notes() -> Vec<String> { backup::take_notes() }

/// Core 2.4.0: whether Core started on blank settings next to a good copy, and the copies it could put back.
#[tauri::command]
fn core_settings_recovery() -> settings_recovery::Recovery { settings_recovery::recovery() }

/// Core 2.4.0: puts the chosen copy back (the frontend reloads its page after).
#[tauri::command]
async fn core_settings_restore(app: AppHandle, id: String) -> Result<(), String> {
    use tauri::Manager;
    tauri::async_runtime::spawn_blocking(move || settings_recovery::restore(&app.state::<crate::store::AppState>(), &id))
        .await.map_err(|_| "Couldn't put the settings back".to_owned())?
}

/// Core 2.4.0: he chose to start fresh; settings saves go on.
#[tauri::command]
fn core_settings_start_fresh() { settings_recovery::start_fresh() }

/// The frontend's word that this version's screen came up and stayed (rollback.rs).
#[tauri::command]
fn core_started(app: AppHandle) {
    let version = app.package_info().version.to_string();
    rollback::confirm(&version);
    tauri::async_runtime::spawn(rollback::keep_current(version));
}

#[tauri::command]
async fn ha_test(address: String) -> Result<home_assistant::Test, String> { home_assistant::test(&address).await }

#[tauri::command]
async fn ha_publish(address: String, entity: String, state: String, attributes: serde_json::Value) -> Result<(), String> {
    home_assistant::publish(&address, &entity, &state, attributes).await
}

#[tauri::command]
async fn ha_fire(address: String, kind: String, data: serde_json::Value) -> Result<(), String> {
    home_assistant::fire(&address, &kind, data).await
}

#[tauri::command]
fn ha_listen(app: AppHandle, address: String) -> Result<(), String> { home_assistant::listen(app, &address) }

#[tauri::command]
fn ha_stop() { home_assistant::stop(); }

#[tauri::command]
fn ha_status() -> home_assistant::Status { home_assistant::status() }

#[tauri::command]
async fn ha_streaming() -> Option<bool> { tauri::async_runtime::spawn_blocking(home_assistant::streaming).await.ok().flatten() }

/// Core 2.0.0: calls a Home Assistant service on one of the player's entities (a light on or off, a script,
/// a scene), chosen in Settings › Home Assistant. `entity` is `domain.object_id`; `data` is optional flat
/// service data (brightness, transition...).
#[tauri::command]
async fn ha_service(address: String, domain: String, service: String, entity: Option<String>, data: Option<serde_json::Value>) -> Result<ha_control::Outcome, String> {
    ha_control::service(&address, &domain, &service, entity.as_deref(), data).await
}

/// Core 2.0.0: one entity's state as Home Assistant reports it (state + friendly_name only), so the Entities
/// widget's switch knows whether to turn it on or off.
#[tauri::command]
async fn ha_entity_state(address: String, entity: String) -> Result<ha_control::EntityState, String> {
    ha_control::entity_state(&address, &entity).await
}

/// Core 2.2.0: hold Y asks Jarvis at home (Home Assistant's conversation API, naming the Jarvis agent).
#[tauri::command]
async fn ha_ask(address: String, words: String, context: Option<String>, agent: Option<String>, conversation: Option<String>) -> Result<home_assistant::Reply, String> {
    home_assistant::ask(&address, &words, context.as_deref(), agent.as_deref(), conversation.as_deref()).await
}

/// Core 2.2.0: the assistants Home Assistant has, to find Jarvis.
#[tauri::command]
async fn ha_assistants(address: String) -> Result<home_assistant::Assistants, String> { home_assistant::assistants(&address).await }

/// Core 2.3.0: Jarvis says home's answer in home's own voice (Home Assistant's text-to-speech); None when home has none.
#[tauri::command]
async fn ha_speak(address: String, text: String, agent: Option<String>) -> Result<Option<home_assistant::Spoken>, String> {
    home_assistant::speak(&address, &text, agent.as_deref()).await
}

/// Core 2.5.0: the Jarvis hub's Home: what he labelled "Core" in Home Assistant, and the weather.
#[tauri::command]
async fn ha_hub(address: String) -> Result<home_assistant::Hub, String> { home_assistant::hub(&address).await }

/// Core 2.5.0: a Home tile's A or slider: one allowed service on one labelled entity (never a lock, garage or alarm).
#[tauri::command]
async fn ha_home_call(address: String, entity: String, action: String, value: Option<f64>) -> Result<home_assistant::HomeEntity, String> {
    home_assistant::home_call(&address, &entity, &action, value).await
}

/// Core 2.5.0: a lock, garage or alarm tile's A: Latveria's script asks his phone; only the phone's tap acts.
#[tauri::command]
async fn ha_home_confirm(address: String, entity: String) -> Result<(), String> { home_assistant::home_confirm(&address, &entity).await }

/// Core 2.2.0: Core is about to restart or shut the PC down itself, after asking: its own shutdown isn't held back.
#[tauri::command]
async fn power_guard_allow(app: AppHandle) { let _ = tauri::async_runtime::spawn_blocking(move || power_guard::allow(&app)).await; } // 3.4.0 (tour 3)

/// Core 2.3.0: the shortcut table from Settings › Controllers › Shortcuts; Rust keeps the ones that work over games.
#[tauri::command]
fn shortcuts_in_games(list: Vec<shortcuts::Entry>) { shortcuts::set_table(&list); }

/// Core 2.3.0: the Mute all sound shortcut.
#[tauri::command]
async fn shortcut_mute() -> Result<(), String> { tauri::async_runtime::spawn_blocking(shortcuts::mute).await.map_err(|e| e.to_string())? }

// Core 1.4.0, media: the capture button, the Media page, picture in picture, voice in Search.

/// The capture button on or off, where captures go (None: Videos › Captures) and the running game's name.
#[tauri::command]
fn capture_configure(enabled: bool, folder: Option<String>, game: Option<String>, page: Option<String>) { capture::configure(enabled, folder, game, page); }

/// The capture button of a pad Core's page reads itself (SDL's pads are read in Rust).
#[tauri::command]
fn capture_button(app: AppHandle, down: bool) { capture::button(&app, down); }

/// The Control Center's Capture item: "shot", or "clip" (starts, or stops the one recording).
#[tauri::command]
fn capture_now(app: AppHandle, kind: String, delay_ms: Option<u64>) -> Result<(), String> { capture::now(&app, &kind, delay_ms.unwrap_or(0)) }

/// The capture overlay's page asks what to show once it has loaded.
#[tauri::command]
fn capture_overlay_state() -> Option<capture::CaptureEvent> { capture::overlay::state() }

#[derive(serde::Serialize)]
#[serde(rename_all = "camelCase")]
struct CaptureStatus { recording_since: Option<u64>, folder: Option<String>, game_bar_folder: Option<String>, game_bar_captures: bool }

#[tauri::command]
async fn capture_status() -> CaptureStatus {
    tauri::async_runtime::spawn_blocking(|| CaptureStatus {
        recording_since: capture::recording_since(),
        folder: capture::folder().map(|path| path.to_string_lossy().into_owned()),
        game_bar_folder: capture::game_bar_folder().map(|path| path.to_string_lossy().into_owned()),
        game_bar_captures: capture::game_bar::captures_on(),
    }).await.unwrap_or(CaptureStatus { recording_since: None, folder: None, game_bar_folder: None, game_bar_captures: false })
}

/// Game Bar's own captures off (or back on), on the player's press in Settings.
#[tauri::command]
async fn capture_game_bar_set(on: bool) -> Result<(), String> {
    tauri::async_runtime::spawn_blocking(move || capture::game_bar::set_captures(on)).await.map_err(|error| error.to_string())?
}

/// Every screenshot and clip on the PC, newest first (read in place).
#[tauri::command]
async fn captures_list(app: AppHandle) -> Vec<captures::Capture> {
    tauri::async_runtime::spawn_blocking(move || captures::list(&app)).await.unwrap_or_default()
}

/// Share: the capture goes on the clipboard as a file.
#[tauri::command]
async fn capture_share(app: AppHandle, path: String) -> Result<(), String> {
    tauri::async_runtime::spawn_blocking(move || captures::copy(&app, &path)).await.map_err(|error| error.to_string())?
}

/// Delete, after the page asked: to the Recycle Bin only.
#[tauri::command]
async fn capture_recycle(app: AppHandle, path: String) -> Result<(), String> {
    tauri::async_runtime::spawn_blocking(move || captures::recycle(&app, &path)).await.map_err(|error| error.to_string())?
}

/// Opens or moves the picture-in-picture window (an async command: it waits for the main thread). 2.0.0: `aspect`
/// shapes it to the video's picture, `glide` (ms) moves an open window there smoothly.
#[tauri::command]
async fn pip_place(app: AppHandle, corner: pip::Corner, size: pip::Size, aspect: Option<f64>, glide: Option<u32>, warp: Option<bool>,
    spot: Option<pip::Spot>) -> Result<(), String> {
    if let Some(warp) = warp { pip::set_warp_stage(warp); } // 2.2.0: whether Warp's middle holds the video
    // 3.3.0 (W2): `spot`, the place he chose with Home + the left stick (outside games), wins over the corner.
    // 3.4.0 (tour 3, 7): on picture in picture's own worker, in the order asked (pip.rs `serial`).
    pip::serial(move || pip::place(&app, corner, size, aspect, glide.unwrap_or(0), spot)).await?
}

/// 2.0.0: moves the picture-in-picture window onto the Player card or into Warp's middle (physical pixels).
/// 3.4.0 (his 3.3.0 tour 1 and 3): async, on picture in picture's own worker; a plain command ran on the main thread and
/// its resize came straight back into it.
#[tauri::command]
async fn pip_glide(app: AppHandle, rect: pip::Rect, ms: u32) -> Result<(), String> { pip::serial(move || pip::glide(&app, rect, ms)).await? }

/// 2.0.0: lowers the game's sound while picture in picture plays (`dirs`: the running games' folders), or puts it back.
/// 3.4.0: async (it reads Windows' audio sessions).
#[tauri::command]
async fn pip_duck(on: bool, dirs: Vec<String>) { let _ = pip::serial(move || pip::duck(on, dirs)).await; }

/// 3.4.0 (the 12:22 AM freeze, his 27 Dec log): async, on picture in picture's own worker. The plain command destroyed the
/// window and brought Core in front from the main thread inside the page's call, and the main thread then waited on a lock
/// inside a window message for 30 s.
#[tauri::command]
async fn pip_close(app: AppHandle, front: bool) {
    let started = std::time::Instant::now();
    let _ = pip::serial(move || pip::close(&app, front)).await;
    crate::log::info(&format!("[core:pip] closed off the main thread in {} ms", started.elapsed().as_millis()));
}

/// 3.4.0 (tour 6): a podcast's video Core's own player couldn't get plays in Core's signed-in YouTube page inside the
/// small window (pip_youtube.rs).
#[tauri::command]
async fn pip_youtube(app: AppHandle, id: String, at: Option<u32>) -> Result<(), String> {
    pip::serial(move || pip_youtube::open(&app, &id, at.unwrap_or(0))).await?
}

/// 3.4.0 (tour 6): play or pause, a skip or the volume, on that page's video.
#[tauri::command]
async fn pip_youtube_do(app: AppHandle, action: String, by: Option<f64>, level: Option<f64>) -> Result<(), String> {
    pip::serial(move || pip_youtube::act(&app, &action, by, level)).await?
}

/// Core 3.5.0 (tour 20): the YouTube page's video in picture in picture: seconds in, length, playing (None: no page yet).
#[tauri::command]
async fn pip_youtube_time(app: AppHandle) -> Option<(f64, f64, bool)> { pip_youtube::time(&app).await }

/// 3.4.0 (tour 6): in the big view the page leaves the foot of the window to its controls (`share` of its height).
#[tauri::command]
async fn pip_youtube_fit(app: AppHandle, share: Option<f64>) -> Result<(), String> {
    pip::serial(move || {
        use tauri::Manager;
        let bottom = share.filter(|value| value.is_finite() && *value > 0.0)
            .and_then(|value| app.get_window(pip::LABEL).and_then(|window| window.inner_size().ok().zip(window.scale_factor().ok()))
                .map(|(size, scale)| f64::from(size.height) / scale * value.min(0.5)));
        pip_youtube::fit(&app, bottom)
    }).await?
}

/// 3.3.0 (W1): the picture-in-picture page has its first frame; the window that waited hidden at its place shows.
#[tauri::command]
async fn pip_reveal(app: AppHandle, why: Option<String>) {
    let why = why.unwrap_or_else(|| "first frame ready".to_owned());
    let _ = pip::serial(move || pip::reveal(&app, &why)).await;
}

/// 2.1.0: onto the Player card's slot, given in its page's CSS pixels (`label`: "main" or the Control Center's window).
/// Core 3.0.1: an async command, like pip_place. With `open` it makes the window, which waits on the main thread; run as
/// a plain command it ran ON the main thread and waited for itself, so Core froze (his 3.0.0 tour: Home + Start over a
/// Streaming video).
#[tauri::command]
async fn pip_dock(app: AppHandle, label: String, rect: pip::CssRect, view: pip::CssSize, ms: u32, warp: Option<bool>, open: Option<bool>) -> Result<(), String> {
    if label != "main" && label != "control-center" { return Err("Not a Core window".into()); }
    if let Some(warp) = warp { pip::set_warp_stage(warp); } // 2.2.0: a launch is on while Warp's middle holds the video
    // 3.0.0 (B7, Q1): `open` makes the window right there when it isn't open yet (on the Player card, or full screen).
    pip::serial(move || pip::dock(&app, &label, rect, view, ms, open.unwrap_or(false))).await?
}

/// 2.1.0: the big view (about 85% of the screen's height), or its end.
/// 3.4.0 (his 3.3.0 tour 1: the big view froze Core, 2 of 2): async, on picture in picture's own worker. As a plain command
/// it resized the window from the main thread inside the page's call (3.2.0 resized from another thread).
#[tauri::command]
async fn pip_big(app: AppHandle, on: bool, aspect: Option<f64>, ms: Option<u32>) -> Result<(), String> {
    pip::serial(move || pip::set_big(&app, on, aspect, ms.unwrap_or(0))).await?
}

/// Hold Y (Jarvis) or Y in Search: listens until `voice_stop` (Core 2.5.0: Core's own ears or Windows' service, voice.rs).
/// `source`: "y", "view" or "search". Returns once the mic is really open, or with the reason it can't listen.
/// Core 3.2.0: `auto` "follow" (after a question of Jarvis's) or "dictate" (the Speak key) ends it by itself.
#[tauri::command]
async fn voice_start(app: AppHandle, source: Option<String>, auto: Option<String>) -> Result<(), String> {
    let source = source.unwrap_or_else(|| "y".into());
    let auto = auto.as_deref().and_then(voice::Auto::named);
    tauri::async_runtime::spawn_blocking(move || voice::start(&app, &source, auto)).await.map_err(|error| error.to_string())?
}

#[tauri::command]
fn voice_stop() { voice::stop(); }

/// Core 2.0.0: the TV's address and MAC as Core Legacy remembered them (nothing else is read from its settings).
#[tauri::command]
async fn lgtv_legacy() -> lgtv::Remembered { tauri::async_runtime::spawn_blocking(lgtv::legacy_tv).await.unwrap_or_default() }

/// Core 2.0.0: whether Windows Firewall would keep the TVs' answers out.
#[tauri::command]
async fn lgtv_firewall() -> bool { tauri::async_runtime::spawn_blocking(lgtv::firewall_blocks).await.unwrap_or(false) }

/// Core 2.0.0: opens Windows' list of apps allowed through the firewall.
#[tauri::command]
fn lgtv_firewall_open() -> Result<(), String> { lgtv::open_firewall() }

/// Core 2.0.0: the launcher Warp covers now, or stepped aside for (warp_launchers.rs).
#[tauri::command]
fn warp_launcher_state() -> warp_launchers::State { warp_launchers::state() }

/// Core 2.0.0: A on Warp while it covers a launcher lets the launcher through. 2.1.0: shows it over Warp.
#[tauri::command]
fn warp_launcher_step_aside() { warp_launchers::show(); }

/// Core 3.0.0 (L9): Steam's featured picks and CheapShark's top-rated Steam deals, as store entries, for the Deal of the day.
#[tauri::command]
async fn store_deal_sources(language: String) -> deal_sources::DealSources {
    let language: String = language.chars().filter(|ch| ch.is_ascii_alphanumeric() || *ch == '_').take(24).collect();
    deal_sources::read(&language).await
}

/// Core 2.1.0: B on Warp while a launcher stands over it puts it back under Warp.
#[tauri::command]
fn warp_launcher_hide() { warp_launchers::hide(); }

/// Core 2.1.0: the white box after a restart. Lists (and logs) every other visible window over the bottom left of Core's
/// window, front to back; the page logs its own side (src/eternal/shell/whiteBox.ts).
#[tauri::command]
async fn screen_probe(app: AppHandle, reason: String) -> Vec<screen_probe::Seen> {
    let main = window_lookup::main_window(&app).and_then(|window| window.hwnd().ok()).map(|hwnd| hwnd.0 as isize).unwrap_or(0);
    let reason: String = reason.chars().filter(|c| !c.is_control()).take(60).collect();
    let seen = tauri::async_runtime::spawn_blocking(move || screen_probe::windows_over(main)).await.unwrap_or_default();
    screen_probe::log(&reason, &seen);
    seen
}

/// Settings › MCP: whether the server listens, its port, URL and token (read from the listener state;
/// the endpoint file holds the same values).
#[tauri::command]
fn mcp_status(app: AppHandle) -> mcp::McpStatus {
    mcp::status(&app)
}

/// Settings › MCP's switch: stores `settings.aster.eternal.mcpEnabled` and starts or stops the
/// listener now. `ETERNAL_MCP=off` is a hard kill switch and wins over the switch.
#[tauri::command]
async fn mcp_set_enabled(app: AppHandle, enabled: bool) -> mcp::McpStatus {
    mcp::set_enabled(&app, enabled).await
}

/// Settings › MCP's arming flag: stores `settings.aster.eternal.mcpAllowWrites`. While it is off the
/// MCP write tools refuse; the listener reads the setting on every call, so no restart is needed.
#[tauri::command]
async fn mcp_set_allow_writes(app: AppHandle, allowed: bool) -> mcp::McpStatus {
    mcp::set_writes_allowed(&app, allowed).await
}

/// Settings › MCP's network switch: stores `settings.aster.eternal.mcpNetwork` and restarts the
/// listener on 0.0.0.0 (on) or 127.0.0.1 (off). The token stays required either way.
#[tauri::command]
async fn mcp_set_network(app: AppHandle, network: bool) -> mcp::McpStatus {
    mcp::set_network(&app, network).await
}

pub fn init() -> TauriPlugin<Wry> {
    tauri::plugin::Builder::<Wry, ()>::new("eternal")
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
            mic_state, mic_mute, power_sleep, parsec_state, parsec_set_hosting, parsec_open, parsec_accept,
            store_prices, store_dlc, store_dlc_known, store_list, buy_on_steam, buy_at_shop, steam_activate_product, store_window_fallback,
            warp_settings, launchers_mark, launchers_after_game,
            lgtv_discover, lgtv_pair, lgtv_status, lgtv_forget, lgtv_wake, lgtv_sleep, lgtv_switch, lgtv_turn_on,
            fps_status, fps_setup, fps_reading, perf_overlay_set, opti_state, opti_install, opti_remove, opti_configure,
            lossless_profile_save, steam_input_open, guide_videos, guide_list, guide_read,
            steam_dlc_list, steam_dlc_switch, steam_download_cancel, steam_controller_layout, launch_skip_known, rom_to_recycle_bin, steam_uninstall_window,
            launcher_override_cmd::launcher_override_get, launcher_override_cmd::launcher_override_set, launcher_override_cmd::launcher_override_clear,
            launcher_override_cmd::launcher_pick_program,
            boxart_clean, boxart_region_set, emulator_save_state,
            steam_owns, steam_follow_downloads,
            podcast_search, podcast_feed,
            vibepollo_state, vibepollo_service, vibepollo_read, vibepollo_configure, vibepollo_add_apps, vibepollo_pair, vibepollo_restart,
            stream_mute_outputs,
            wiimote_pointer, emulator_hotkeys, emulator_action,
            sources_list, sources_test, sources_add, sources_remove, sources_search, sources_fetch, sources_jobs, sources_cancel, sources_clear_finished,
            health_system, health_fix, backup_list, backup_create, backup_restore_settings, backup_restore_saves, backup_notes, core_started,
            ha_test, ha_publish, ha_fire, ha_listen, ha_stop, ha_status, ha_streaming, ha_service, ha_entity_state,
            capture_configure, capture_button, capture_now, capture_overlay_state, capture_status, capture_game_bar_set,
            captures_list, capture_share, capture_recycle, pip_place, pip_close, voice_start, voice_stop,
            forge::forge_overview, forge::forge_tile, forge::forge_game, forge::forge_set_enabled, forge::forge_order, forge::forge_plugins, forge::forge_swap, forge::forge_profile, forge::forge_next_profile, forge::forge_remove, forge::forge_browse, forge::forge_install, forge::forge_install_framework, forge::forge_jobs, forge::forge_job_cancel, forge::forge_jobs_clear, forge::forge_fomod_finish, forge::forge_nexus_open, forge::forge_nexus_status, forge::forge_requirements, forge::forge_check_updates, forge::forge_update, forge::forge_saves, forge::forge_save_now, forge::forge_save_restore, forge::forge_before_play, forge::forge_session, forge::forge_last_good, forge::forge_offline_launch, forge::forge_storage, forge::forge_free, forge::forge_phone_start, forge::forge_phone_status, forge::forge_phone_stop, forge::forge_legacy, forge::forge_legacy_import, forge::forge_legacy_skip, forge::forge_rom_choice, forge::forge_loader_launch,
            control::control_state, control::control_live, control::control_profiles, control::control_profile, control::control_profile_save,
            control::control_profile_new, control::control_game_profile, control::control_profile_choose, control::control_game, control::control_show_all,
            download_queue_state, download_queue_act, // Core 3.3.0 (T25Queue)
            steam_install_begin, boxart_banners, catalog_art, catalog_details,
            pip_glide, pip_duck,
            ytm_page::ytm_speed_dial, ytm_page::ytm_podcasts, ytm_page::ytm_podcast_show, ytm_page::ytm_station,
            warp_launcher_state, warp_launcher_step_aside, lgtv_legacy, lgtv_firewall, lgtv_firewall_open,
            mcp_status, mcp_set_enabled, mcp_set_allow_writes, mcp_set_network,
            desktop_show, desktop_restore,
            screen_probe,
            warp_launcher_hide,
            ytm_page::ytm_home, ytm_page::ytm_song_info, ytm_page::ytm_lyrics, ytm_page::ytm_rate, ytm_page::ytm_save, ytm_page::ytm_explore,
            warp_launcher_state, warp_launcher_step_aside, lgtv_legacy, lgtv_firewall, lgtv_firewall_open,
            store_exclusives, store_not_on_steam, store_open_exclusive,
            resume::resume_state, resume::resume_check, resume::resume_suspend, resume::resume_resume, resume::resume_release, resume::resume_force_close,
            pip_dock, pip_big, pip_reveal,
            pip_youtube, pip_youtube_do, pip_youtube_fit, // Core 3.4.0 (tour 6)
            steam_install_open,
            steam_downloads_open,
            bluetooth::bluetooth_state, bluetooth::bluetooth_set,
            ha_ask, ha_assistants, power_guard_allow,
            shortcuts_in_games, shortcut_mute,
            steam_types::steam_app_types,
            ha_speak,
            bluetooth_devices::bluetooth_devices, bluetooth_devices::bluetooth_audio_connect,
            quick_tiles::quick_extras, quick_tiles::quick_extra_set, quick_tiles::quick_network,
            app_close::app_force_close,
            shortcuts_in_games, shortcut_mute,
            core_settings_recovery, core_settings_restore, core_settings_start_fresh,
            steam_check::steam_download_check, steam_check::steam_download_try,
            music_library::music_library_saved, music_library::music_library_refresh, music_library::music_library_counts,
            ytm_page::ytm_collection, ytm_page::ytm_search,
            ytm_prefetch::ytm_ready, music_check::music_self_check,
            mic::core_mic_mute_toggle, mic::core_mic_state, mic::core_mic_auto, tour_report::core_tour_report,
            resume::resume_picture,
            ha_hub, ha_home_call, ha_home_confirm,
            ytm_page::ytm_watch_stream,
            buy_on_xbox, store_owned_now, store_window_close, store_rotation_list,
            shortcuts::shortcuts_front_game,
            voice::voice_cancel, voice::voice_model_state, voice::voice_model_download, voice::voice_model_cancel, voice::voice_check, voice::voice_duck,
            mic::core_mic_devices, mic::core_mic_use,
            home_keys::home_keys_status, home_keys::home_keys_restart_steam,
            steam_desktop::steam_desktop_status, steam_desktop::steam_desktop_restart_steam,
            forge::forge_legacy_assign,
            store_deal_sources,
            ingame::ingame_context, ingame::ingame_action, ingame::ingame_log, ingame::ingame_dial, ingame::ingame_dial_state, ingame::ingame_clip_set,
            pad_pictures::pad_pictures_state, pad_pictures::pad_pictures_pick, pad_check::pad_check_save, pad_check::pad_check_list,
            pad_check::pad_check_rumble, wiimote_ext::wiimote_check_buzz, wiimote_ext::wiimote_buzz_set,
            control::gyro::control_gyro_calibrate, control::gyro::control_gyro_state, control::gyro::control_flick_test,
            control::hud::control_hud_state, control::hud::control_hud_jarvis,
            control::layouts::control_steam_layouts, control::layouts::control_steam_layout_use, control::layouts::control_profile_places,
            control::layouts::control_profile_export, control::layouts::control_profile_files, control::layouts::control_profile_import,
            steam_size::steam_size_before, steam_size::steam_sizes_known,
            ytm_page::ytm_playlists, ytm_page::ytm_add_to_playlist, ytm_page::ytm_credits, lyrics::music_lyrics_timed,
            saves::saves_status, saves::saves_turn_on, saves::saves_before_play, saves::saves_after_play, saves::saves_before_resume, saves::saves_choose,
            romm_pair::romm_pair_state, romm_pair::romm_pair, romm_pair::romm_forget_password, romm_pair::romm_unpair,
            emu_keep::emu_versions, emu_keep::emu_go_back, emu_keep::emu_allow_update,
            ps2_card::ps2_card_state, ps2_card::ps2_card_switch, ps2_card::ps2_card_back,
            emulation_readiness, emulation_play_check, romm_fetch_bios, disc_state, disc_next,
            picture::picture_status,
            guitar::guitar_state,
            ps4::ps4_setup, ps4::ps4_modules, romm_collections,
            saves::saves_history, saves::saves_go_back, saves::saves_overview, saves::handhelds::handhelds_list,
            romm_pair::romm_pair_start, romm_pair::romm_pair_poll, romm_pair::romm_pair_cancel,
            mic::core_mic_list, mic::core_mic_order, mic::core_mic_meter, mic::core_mic_hear_yourself,
            home_lights::ha_lights_read, home_lights::ha_lights_start, home_lights::ha_lights_end, home_lights::ha_lights_following,
            phone_send::phone_send_start, phone_send::phone_send_status, phone_send::phone_send_stop,
            steam_quiet::steam_quiet_status, steam_quiet::steam_quiet_restart,
            screen_choice::core_screens, screen_choice::core_screen_try, screen_choice::core_screen_keep, screen_choice::core_screen_done,
            driver_removal::core_drivers, driver_removal::core_driver_remove,
            direct_downloads::direct_downloads_state, direct_downloads::direct_downloads_set, direct_downloads::direct_downloads_try, direct_downloads::direct_downloads_usual,
            install_places::install_places, install_places::install_place_ready, install_places::steam_licence_before, install_places::steam_licence_agree,
            store_saves::store_saves, store_saves::store_saves_bring_back,
            emu_move::emu_core_copies, emu_move::emu_move_copy, emu_move::emu_xbox_to_xbased,
            emu_move::emu_xbox_state, emu_move::emu_xbox_back, emu_cemu_choices, emu_cemu_choose, emu_patches_now,
            xbox_friends_read, xbox_game_bar_open, xbox_messages_inbox, xbox_messages_thread, xbox_messages_send,
            two_screens::core_second_screen, screen_controls::core_tv_state, screen_controls::core_tv_do, screen_controls::core_monitor_state, screen_controls::core_monitor_do, two_screen_games::core_two_screens, two_screen_games::core_two_screens_swap, dock::core_dock_show, dock::core_dock_gate, dock::core_dock_measure, second_open::core_second_open_state, second_open::core_second_arm, second_open::core_second_move, control::screens::core_controller_move,
            console_folder::emu_console_folder, console_folder::emu_dead_emulators,
            livetv_keep, livetv_hz, livetv_hz_restore, scores_games,
            simkl::simkl_status, simkl::simkl_connect_start, simkl::simkl_connect_poll, simkl::simkl_disconnect, simkl::simkl_scrobble, simkl::simkl_playback,
            skip_preview::stremio_skip_frame,
            new_games::core_coming_details, new_games::core_series_search, new_games::core_store_games, new_games::core_release_states, new_games::core_vr_state, new_games::core_workshop_items, new_games::core_port_shortcuts, new_games::core_port_open, new_games::core_port_link, new_games::core_vr_start, new_games::core_workshop_open,
            four_k::four_k_check, four_k::four_k_fill, four_k::four_k_restore,
            anticheat::anticheat_check,
            recycled::recycled_list, recycled::recycled_clear, amd_driver_newest,
            sharper::sharper_shaders, sharper::yt_picture_set,
            dated_log_add, dated_log_starts,
            ytm_page::ytm_history_days,
            pip_youtube_time, skip_preview::stremio_skip_want,
            adult::adult_found, adult::adult_ids_set, adult::adult_steam_private, adult::adult_friends_before, adult::adult_friends_after,
            forza::core_forza_listen, forza::core_forza_stop, forza::core_forza_state, forza::core_forza_gate, missable::core_missable_progression, button_names::core_button_names,
            ra_guide_page, guide_manual, guide_manual_page,
            monitor_room::core_monitor_brightness_soft, monitor_room::core_monitor_try_hz, monitor_room::core_sleep_watch, monitor_room::core_night_youtube,
            ytm_player::ytm_goto, ytm_player::ytm_skip_fade, pip::pip_game_share, ytm_page::ytm_save_playlist,
            youtube_lists::youtube_lists, youtube_lists::youtube_search, youtube_lists::youtube_list_act, youtube_page::youtube_resume_next, youtube_page::youtube_skip_refresh,
            tour_report::core_activities_picture,
            amd_driver::amd_watch_start, amd_driver::amd_watch_state, hang_watch::core_hang_note,
            emulation_file_gone])
        .setup(|app, _api| {
            adult::at_start(app); // Core 3.5.0: Discord and Xbox put back if a crash left them put away for an adult game
            core_folders::start(); // Core 3.2.0: copies what Core saved in Documents into its own folder, once (never OneDrive)
            boot_report::start(app); // Core 3.3.0: two looks per start (2 and 10 minutes in) for the tour report
            gaming_mode_keep::keep(app); // Core 1.4.0: Gaming Mode's sign-in line put back if it went missing
            mcp::start(app);             // Core 1.4.0 (Eternal): the MCP server (docs/eternal/MCP-DESIGN.md)
            control::init(app); // Core 2.0.0: Core Control clears what a previous run hid, keeps Steam's Xbox support off
            resume::init(app); // Core 2.1.0: Quick Resume picks up games still suspended from before Core restarted
            steam_silent::start(app); // Core 2.2.0: Steam's windows stay hidden unless the player asks for Steam
            club::warm_up(app); // Core 2.2.0: the club's data is read a minute after Core starts
            power_guard::init(app); // Core 2.2.0: Windows' own shutdown screen names a suspended game
            mic::start(app); // Core 2.5.0: the controller's mic when plugged in, the mic mute and its badge over games
            voice::init(app); // Core 2.5.0: where Core's own ears are, and levels a previous run left lowered
            home_keys::start(app); // Core 3.0.0: Steam's and Game Bar's own Home buttons off while Gaming Mode is on, back when it's off
            steam_quiet::start(app); // Core 3.2.0 (P3, P4): Steam's overlay off and the quiet moment for Steam's files
            shop_check::start(app); // Core 3.2.0 (T1): the shops' addresses checked once per build, a few minutes after start
            screen_choice::start(app); // Core 3.3.0: the chosen screen is followed (off, back, renumbered)
            direct_jobs::start(app); // Core 3.3.0: direct Steam downloads a restart of Core interrupted go on, or come back paused
            optiscaler::start(app); // Core 3.3.0: frame generation set before 3.3.0 moves to the keys OptiScaler reads now, once per game
            two_screens::start(app); // Core 3.3.0: the lower screen followed (on, off, renumbered); its pieces come back to the TV
            duck_pending::start(); // Core 3.4.0 (code check 54): levels lowered for a game that closed while lowered come back
            hang_watch::start(app); // Core 4.0.0 (tour 27): holds over 2 s recorded, with the windows opened meanwhile
            amd_driver::watch(app.clone(), None); // Core 4.0.0 (tour 22): a driver watch a restart interrupted carries on
            Ok(())
        })
        .build()
}
