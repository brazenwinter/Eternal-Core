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
