//! Aster features Core keeps in the tree but switched off, one named switch each, with why (docs/eternal/UPSTREAM.md).

/// Aster 1.2 stops the game itself while the Control Center is over it (panel_hold.rs, and setup_pad.rs for a game running
/// as administrator). In Core it is a switch, off at first (Settings › Control Center, "Pause the game under the Control
/// Center", settings `eternal.pauseUnderPanel`). Quick Resume always goes first: a game it holds is never stopped here, and
/// the panel lets go of a game before Quick Resume suspends it (resume.rs). Only Flycast rests with the switch off, as in
/// 1.0: it reads the pad from behind and can't be told not to.
pub fn pause_game_under_panel() -> bool {
    use tauri::Manager;
    let Some(state) = crate::eternal::resume::app().and_then(|app| app.try_state::<crate::store::AppState>()) else { return false };
    // Asked from the window's own thread: never waits for a save in progress. Busy means the game keeps running, once.
    let Ok(user) = state.user.try_lock() else { return false };
    switched_on(user.settings.aster.as_ref())
}

fn switched_on(aster: Option<&serde_json::Value>) -> bool {
    aster.and_then(|aster| aster.pointer("/eternal/pauseUnderPanel")).and_then(serde_json::Value::as_bool).unwrap_or(false)
}

fn flycast(executable: Option<&str>) -> bool {
    executable.and_then(|path| path.rsplit(['\\', '/']).next()).is_some_and(|name| name.eq_ignore_ascii_case("flycast.exe"))
}

/// Whether the game with this program and process may be stopped while the panel is over it.
pub fn pauses_under_panel(pid: u32, executable: Option<&str>) -> bool {
    (flycast(executable) || pause_game_under_panel()) && !crate::eternal::resume::parked_pid(pid)
}

/// Windows 11 lets a stopped game go on by itself if Core ends in any way. Windows 10 can't: there a crash would leave the
/// game stopped until Core starts again, so only Flycast, which always rested, is stopped without that.
pub fn may_stop_for_good(executable: Option<&str>) -> bool { flycast(executable) }

#[cfg(test)]
mod panel_tests {
    #[test]
    fn only_flycast_rests_while_the_switch_is_off() {
        assert!(super::pauses_under_panel(4_000_000_001, Some(r"C:\Emulators\Flycast\flycast.exe")));
        assert!(!super::pauses_under_panel(4_000_000_001, Some(r"D:\Games\Hades II\Hades2.exe")));
        assert!(!super::pauses_under_panel(4_000_000_001, None));
    }

    #[test]
    fn pausing_is_off_until_switched_on() {
        assert!(!super::switched_on(None));
        assert!(!super::switched_on(Some(&serde_json::json!({ "eternal": {} }))));
        assert!(!super::switched_on(Some(&serde_json::json!({ "eternal": { "pauseUnderPanel": "yes" } }))));
        assert!(super::switched_on(Some(&serde_json::json!({ "eternal": { "pauseUnderPanel": true } }))));
    }

    #[test]
    fn without_windows_letting_go_by_itself_only_flycast_is_stopped() {
        assert!(super::may_stop_for_good(Some(r"C:\Flycast\Flycast.exe")));
        assert!(!super::may_stop_for_good(Some(r"D:\Games\Hades2.exe")));
        assert!(!super::may_stop_for_good(None));
    }
}

/// Aster looks for missing BIOS files, keys and ScummVM's data on public pages (retrobios.rs, retrobios/, asked by
/// bios_folder.rs `sweep`). Off in Core for good: BIOS files come only from his own RomM (romm_bios.rs) or a file he puts in
/// the BIOS folder. The sweep itself stays on: it hands those local files to each emulator.
pub const WEB_BIOS_DOWNLOAD: bool = false;

/// Aster 1.3.5 moves Saturn games in .chd (which Mednafen can't open) to RetroArch, and downloads RetroArch and its Saturn
/// core for them by itself, at start and before a launch (saturn_chd.rs `prepare`). Off in Core: the games move only once
/// RetroArch with its Saturn core is already on this PC (he installs it from Settings › Emulation); until then a launch says
/// what is missing. System files still come only from his RomM or his BIOS folder (`WEB_BIOS_DOWNLOAD`).
pub const SATURN_RETROARCH_BY_ITSELF: bool = false;

/// Aster 1.3.5 looks for an anti-cheat at every game launch (in_game.rs `look_at`, from launcher.rs): it reads the game's
/// folder and asks Steam's store page online, even with Aster Vision off. Off in Core: the shared anti-cheat check
/// (eternal/anticheat.rs) reads Steam's own file on the PC and decides for Aster Vision and OptiScaler alike.
pub const ASTER_ANTICHEAT_LOOK: bool = false;

/// Aster 1.3.6 makes every OptiScaler choice made by hand an automatic one, once (optiscaler.rs `START_OVER`, at start),
/// and takes it out of those games while its switch for every game is off. Off in Core: choices made by hand stay his.
pub const OPTISCALER_START_OVER: bool = false;

/// Aster 1.3.5 asks a game that minimized itself back to the front (guide.rs `watch_game_return` after the Control Center,
/// launch_curtain.rs `Minimized` under the launch screen). Never a game Core has suspended (eternal/resume.rs), and never
/// one whose window is on another screen than Core's own (the monitor under the TV, eternal/second_open.rs).
#[cfg(windows)]
pub fn may_bring_back(window: windows_sys::Win32::Foundation::HWND) -> bool {
    use windows_sys::Win32::Graphics::Gdi::{MonitorFromWindow, MONITOR_DEFAULTTONULL};
    let mut pid = 0;
    unsafe { windows_sys::Win32::UI::WindowsAndMessaging::GetWindowThreadProcessId(window, &mut pid) };
    if pid == 0 { return false; }
    if crate::eternal::resume::parked_pid(pid) {
        crate::log::info("[core:aster] a suspended game minimized itself; it stays where it is");
        return false;
    }
    let Some(main) = crate::eternal::resume::app().and_then(crate::eternal::window_lookup::main_window).and_then(|main| main.hwnd().ok()) else { return true };
    // A minimized window is placed by where it was before it was minimized.
    let (here, there) = unsafe { (MonitorFromWindow(main.0 as _, MONITOR_DEFAULTTONULL), MonitorFromWindow(window, MONITOR_DEFAULTTONULL)) };
    if !here.is_null() && !there.is_null() && here != there {
        crate::log::info("[core:aster] a game on the other screen minimized itself; it stays where it is");
        return false;
    }
    true
}

/// Aster 1.1 moves every original Xbox setup from xemu to xbased at start, without asking (xbased_setup.rs
/// `migrate_in_background`). Off in Core: new setups get xbased, an xemu one keeps playing until he asks for the move
/// (`xbased_setup::move_when_asked`).
pub const XBOX_MOVES_BY_ITSELF: bool = false;

/// Aster 1.2 turns on widescreen, 720p and 60 or 120 FPS patches for every original Xbox game by itself, to suit the screen
/// (xbased_game_improvements.rs: at each start, after an import, and when a game opens). In Core only with his switch for
/// game patches (Settings › Emulation, `eternal.emuPatches`, off at first). A game whose patches he picked keeps his pick.
pub fn xbox_patches_by_themselves(app: &tauri::AppHandle) -> bool { crate::eternal::emu_launch::patches_by_themselves(app) }

/// Aster 1.2 asks for a song's audio with the listener's own YouTube account (youtube_account.rs), reading the sign-in's
/// cookies for its TV route. Off in Core: YouTube Music's own player in Core's signed-in page plays the songs, the backup
/// uses no account, and the sign-in never leaves that page (src/eternal/music/noCookies.test.mjs). Its ways without an
/// account stay on (youtube_audio.rs `quick`).
pub const YOUTUBE_ACCOUNT_AUDIO: bool = false;

/// Aster installs a Steam game through Steam's own wizard or Steam's own window when its direct route doesn't take it
/// (steam_install.rs `start`). Off in Core: Core's silent route does it (eternal/steam_install.rs), so Steam never comes
/// forward for a download.
pub fn core_takes_steam_installs() -> bool { true }

/// Aster 1.2 refuses to install a Ubisoft game until the Ubisoft account is signed in to Aster (lib.rs `install_game`). Off
/// in Core: not signed in, or with his Ubisoft switch off, Ubisoft Connect installs it as before.
pub const UBISOFT_NEEDS_SIGN_IN: bool = false;

/// Aster 1.2's artwork cleanup (art_cleanup.rs, a few times a day) also deletes the web pictures its own library doesn't
/// name. Off in Core: Core's pages show pictures only the page knows (box art, the Club, the store lists), so to that
/// cleanup they all look unused. It still takes old covers and scaled copies, which are made again when needed.
pub const ART_CLEANUP_TAKES_WEB_PICTURES: bool = false;

/// Aster 1.2 replaces patches.zip in every PCSX2 it finds, at each start (widescreen_patches.rs). In Core only in the copy
/// Core installed itself: EmuDeck's and any other PCSX2 is left as it is.
pub const PATCHES_FOR_EVERY_PCSX2: bool = false;

/// Aster 1.2 writes its own defaults into the settings of every portable emulator it launches (emulator_native_settings.rs
/// `apply_aster_defaults`). In Core a launch does that only to the copy Core installed: EmuDeck's and any other are changed
/// only when he presses for it on the emulator's settings page.
pub const DEFAULTS_FOR_EVERY_EMULATOR: bool = false;

/// The owner's rule (22 and 24 Dec): Steam is never closed or restarted while a game runs or is suspended in Quick Resume,
/// or for two minutes after one closed, nor while Aster's own library work has it. Why it must stay now, or None. Asked by
/// everything that closes Steam: eternal/steam_tools.rs `close`, and aurelia_library.rs's own check (`busy_reason`) counts
/// the same games. Without Core's app (Setup's uninstall) there is no game to protect.
pub fn steam_must_stay() -> Option<&'static str> {
    #[cfg(windows)]
    { crate::aurelia_library::steam_must_stay(crate::eternal::resume::app()?) }
    #[cfg(not(windows))]
    { None }
}

/// Aster 1.1 tells every page of its own that Windows wants full motion, whatever it says (motion.rs). Off in Core: Windows'
/// Animation effects setting reaches Core's pages, as in 3.2.0. The page's half: src/eternal/asterGuards.ts, same name.
pub const MOTION_WHATEVER_WINDOWS_SAYS: bool = false;

/// Aster 1.2 asks PCGamingWiki about every installed PC game in the background (dualsense_support.rs `watch`), to know which
/// ones need an Xbox controller. Off in Core: Core Control gives every game one, so the answer isn't used, and the names of
/// his games stay on this PC. A game Core Control doesn't take is still asked about as it starts, alone.
pub const ASKS_PCGAMINGWIKI_ABOUT_EVERY_GAME: bool = false;

/// Aster's own Spotify (librespot, its hidden web player, the account pages). Off in upstream Core for good: YouTube Music is
/// his music service, the tab and rows are hidden (src/eternal/services.ts `SPOTIFY_HIDDEN`), and the code leaves after 3.3.0.
/// With it off nothing signs in, pairs (mDNS), renews a token, opens a Spotify page or reads the saved sign-ins, whoever asks:
/// the gates are where each of those begins, `SpotifyConnect::start`, spotify_web.rs `hidden_web` and `account_window`,
/// spotify_profile.rs `exchange`. The files of an Aster sign-in stay where they are. Not Aster's Spotify, so not here: the
/// Spotify app on Windows as what plays now (aster_services.rs, provider_visuals.rs), and what YouTube Music and the TV share
/// with these files (spotify_pcm.rs, spotify_network.rs).
///
/// Eternal fork (Aaron, 25 Dec 2026): ON. The fork restored Spotify's tab on 21 Dec (`SPOTIFY_HIDDEN = false`, commit 098ab34)
/// and keeps it, so the Rust gates are on too and the tab works again. Flip both halves together or neither.
pub const SPOTIFY_RUNS: bool = true;

/// Whether he has Aster's own look on (Settings › General › Aster mode): a feature that Core replaces with its own, and that
/// Aster's page still offers there, runs only then.
pub fn aster_mode(aster: &serde_json::Value) -> bool {
    aster.pointer("/eternal/asterMode").and_then(serde_json::Value::as_bool).unwrap_or(false)
}

/// Aster 1.3's Aster Vision (in_game.rs) goes into every DirectX game a few seconds after it takes the screen, anti-cheat
/// or not. In Core it is off for every game: a switch per game, settings `eternal.asterVision` (an object, a game's id to
/// true; the row comes with drawing 50), and even switched on only where Core's shared anti-cheat check says clear
/// (eternal/anticheat.rs). Aster's own switch in Settings › Video and in each game's Properties stays hidden
/// (src/eternal/asterGuards.ts `ASTER_VISION_ROWS`).
/// Its Vulkan layer for emulators stays off: Core already runs them borderless (gate file 1.3.0).
pub const ASTER_VISION_EMULATORS: bool = false;

fn vision_map(aster: Option<&serde_json::Value>) -> Option<&serde_json::Map<String, serde_json::Value>> {
    aster.and_then(|aster| aster.get("eternal")).and_then(|eternal| eternal.get("asterVision")).and_then(serde_json::Value::as_object)
}

/// Pure: his switch for this game, off unless it says true. Core 3.5.0 (drawing 50): also off while the game is held for the
/// first minute of its frame rate comparison (settings `eternal.asterVisionHeld`, src/eternal/vision/vision.tsx).
pub fn aster_vision_chosen(aster: Option<&serde_json::Value>, id: &str) -> bool {
    vision_map(aster).and_then(|games| games.get(id)).and_then(serde_json::Value::as_bool).unwrap_or(false) && !vision_held(aster, id)
}

/// Pure: the game is in its minute without Aster Vision (the comparison's first half).
pub fn vision_held(aster: Option<&serde_json::Value>, id: &str) -> bool {
    aster.and_then(|aster| aster.pointer("/eternal/asterVisionHeld")).and_then(serde_json::Value::as_array)
        .is_some_and(|list| list.iter().any(|held| held.as_str() == Some(id)))
}

/// Pure: whether any game has it switched on (Aster Vision's thread runs only then).
pub fn aster_vision_any_chosen(aster: Option<&serde_json::Value>) -> bool {
    vision_map(aster).is_some_and(|games| games.values().any(|on| on.as_bool() == Some(true)))
}

fn with_aster<T>(app: &tauri::AppHandle, read: impl FnOnce(Option<&serde_json::Value>) -> T) -> T {
    use tauri::Manager;
    let state = app.state::<crate::store::AppState>();
    let user = state.user.lock().unwrap_or_else(|error| error.into_inner());
    read(user.settings.aster.as_ref())
}

/// His switch for this game alone, without the anti-cheat check: cheap, for a loop.
pub fn aster_vision_switched_on(app: &tauri::AppHandle, id: &str) -> bool { with_aster(app, |aster| aster_vision_chosen(aster, id)) }

pub fn aster_vision_any(app: &tauri::AppHandle) -> bool { with_aster(app, aster_vision_any_chosen) }

/// Switched on and clear. Reads the game's folder the first time: only from Aster Vision's own thread.
pub fn aster_vision(app: &tauri::AppHandle, id: &str) -> bool {
    aster_vision_switched_on(app, id) && crate::eternal::anticheat::check_id(app, id).clear()
}

/// The same without waiting, for the launch window: an answer not known yet counts as not clear this time.
pub fn aster_vision_now(app: &tauri::AppHandle, id: &str) -> bool {
    aster_vision_switched_on(app, id) && crate::eternal::anticheat::clear_now_id(app, id)
}

/// Aster 1.3 asks a window that was made larger to draw a copy of itself (PrintWindow with PW_RENDERFULLCONTENT,
/// gaming_mode/session/fixed_picture.rs) to find a launcher that draws its menu twice. Core stopped asking games for
/// copies of themselves on 21 Dec (eternal/first_frame.rs: suspected in an anti-cheat crash). So only where the shared
/// anti-cheat check already says clear for the window's program; anywhere else, or before the answer is known, Core
/// fills the window as 3.4.0 did.
#[cfg(windows)]
pub fn window_picture_allowed(window: windows_sys::Win32::Foundation::HWND) -> bool {
    let mut pid = 0;
    unsafe { windows_sys::Win32::UI::WindowsAndMessaging::GetWindowThreadProcessId(window, &mut pid) };
    pid != 0 && crate::launcher::exe_of(pid).is_some_and(|exe| crate::eternal::anticheat::clear_now_exe(&exe))
}

/// Aster 1.3's own button for its performance overlay over the game (performance_overlay.rs, drawn by Aster Vision).
/// Off in Core so that two overlays never run: Core's overlay (eternal/perf_overlay) wins. The page side is
/// src/eternal/asterGuards.ts `ASTER_OVERLAY_BUTTON`.
pub const ASTER_OVERLAY: bool = false;

/// Aster 1.3 signs in to Windows by itself and locks the PC on leaving Gaming Mode (console_logon.rs). Off in Core until
/// he turns it on: settings `eternal.windowsSignIn` (true = on; the row comes with drawing 52).
pub fn windows_sign_in(app: &tauri::AppHandle) -> bool { with_aster(app, windows_sign_in_chosen) }

/// Pure: off unless it says true.
pub fn windows_sign_in_chosen(aster: Option<&serde_json::Value>) -> bool {
    aster.and_then(|aster| aster.pointer("/eternal/windowsSignIn")).and_then(serde_json::Value::as_bool).unwrap_or(false)
}

#[cfg(test)]
mod aster_13_tests {
    use serde_json::json;

    #[test]
    fn aster_vision_is_off_for_every_game_until_switched_on_for_one() {
        assert!(!super::ASTER_VISION_EMULATORS);
        assert!(!super::aster_vision_chosen(None, "steam:1"));
        assert!(!super::aster_vision_chosen(Some(&json!({ "eternal": {} })), "steam:1"));
        let one = json!({ "eternal": { "asterVision": { "steam:1": true, "steam:2": false, "steam:3": "yes" } } });
        assert!(super::aster_vision_chosen(Some(&one), "steam:1"));
        assert!(!super::aster_vision_chosen(Some(&one), "steam:2"));
        assert!(!super::aster_vision_chosen(Some(&one), "steam:3"));
        assert!(!super::aster_vision_chosen(Some(&one), "steam:4"));
        assert!(super::aster_vision_any_chosen(Some(&one)));
        assert!(!super::aster_vision_any_chosen(Some(&json!({ "eternal": { "asterVision": { "steam:2": false } } }))));
        // Aster's own "on for every game" switch says nothing in Core.
        assert!(!super::aster_vision_any_chosen(Some(&json!({ "gameCompositorOff": {} }))));
    }

    #[test]
    fn aster_overlay_button_and_windows_sign_in_are_off() {
        assert!(!super::ASTER_OVERLAY);
        assert!(!super::windows_sign_in_chosen(None));
        assert!(!super::windows_sign_in_chosen(Some(&json!({ "eternal": { "windowsSignIn": "true" } }))));
        assert!(super::windows_sign_in_chosen(Some(&json!({ "eternal": { "windowsSignIn": true } }))));
    }

    #[test]
    fn a_held_game_has_no_aster_vision_until_its_first_minute_is_measured() {
        let on = json!({ "eternal": { "asterVision": { "steam:1": true }, "asterVisionHeld": ["steam:1"] } });
        assert!(!super::aster_vision_chosen(Some(&on), "steam:1"));
        let free = json!({ "eternal": { "asterVision": { "steam:1": true }, "asterVisionHeld": ["steam:2"] } });
        assert!(super::aster_vision_chosen(Some(&free), "steam:1"));
        assert!(!super::vision_held(None, "steam:1"));
    }
}

/// Aster 1.3 puts OptiScaler into every game that can use it with one switch (optiscaler.rs `optiscaler_auto`,
/// `put_by_itself`). Left out of Core: OptiScaler goes in one game at a time, from Core's Game settings page, with Core's
/// anti-cheat block (eternal/optiscaler.rs).
pub const OPTISCALER_EVERY_GAME: bool = false;
