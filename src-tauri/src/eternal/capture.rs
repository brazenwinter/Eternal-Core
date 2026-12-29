//! Core 1.4.0, the capture button (board T14MediaButton). Share on an Xbox pad, Create on a DualSense and
//! Capture on a Switch pad: a press saves a screenshot, a hold of half a second starts a clip, and the next
//! press stops it. It works over games too, so the button is read here in Rust from the same SDL loop that
//! reads Home (guide.rs calls `pad` every tick); Core's own page only asks through `button` for pads it reads
//! in the browser, and the Control Center's Capture item through `now`.
//!
//! Screenshots and clips come from Windows Graphics Capture (the API of the Game Bar and OBS). When it won't
//! start, as when Core runs as the Windows shell with no Explorer and so no capture broker (2.0.0, the 1.4.0 tour),
//! they come from DXGI Desktop Duplication instead, the older screen copy that needs neither; the exact reason
//! Windows Graphics Capture refused goes in the log, and Core keeps to Desktop Duplication until it restarts. Clips
//! are encoded by Windows' own Media Foundation H.264 and AAC encoders through the windows-capture crate, with the
//! game's own sound (process loopback, so Core's music and sounds stay out). Everything lands in the user's
//! Videos › Captures, beside Game Bar's, or in a folder chosen in Settings › Controllers › Capture. A small
//! index (core-captures.json) remembers which files are Core's and the game each came from.
//!
//! 2.1.0 (the 2.0.0 tour: "it just restarts", and 1 KB clips): a clip goes Recording → Saving → Idle. A press stops it
//! at once and says "saving" straight away, and presses are ignored until the file is written (and a moment after), so
//! a second hold can't start a new clip. Windows Graphics Capture must deliver its first picture within two seconds or
//! the clip moves to Desktop Duplication before anything is written; the frames that reach the encoder are counted, and
//! a clip that ends with none (or under 64 KB) goes to the Recycle Bin with a notice saying why, instead of sitting in
//! Media as an empty file. While Core records, Xbox Game Bar's own captures are switched off (they also answer an Xbox
//! pad's Share button), and switched back on after, even after a crash (the next start puts them back).

use serde::Serialize;
use std::{
    path::{Path, PathBuf},
    sync::{atomic::{AtomicBool, AtomicU64, Ordering}, Arc, LazyLock, Mutex},
    time::{Duration, Instant, SystemTime, UNIX_EPOCH},
};
use tauri::{AppHandle, Emitter, Manager};

/// The page event for every capture (main window and the overlay above games).
pub(crate) const EVENT: &str = "core-capture";
pub(crate) const OVERLAY: &str = "core-capture";
/// Core 2.3.0: the controls map's one hold length (0.6 s, src/eternal/controls/map.ts HOLD_MS).
const HOLD: Duration = Duration::from_millis(600);
const LONGEST_CLIP: Duration = Duration::from_secs(30 * 60);
const TOAST: Duration = Duration::from_millis(4600);
/// 2.5.0: how long the overlay stays up for a screenshot's flash when nothing else needs it.
const SHUTTER: Duration = Duration::from_millis(700);
/// 2.1.0: after a clip is saved, presses wait this long (the hold that stopped it is still being let go).
const AFTER_SAVE: Duration = Duration::from_millis(1500);
/// 2.1.0: a finished clip smaller than this has no picture in it.
const EMPTY_CLIP: u64 = 64 * 1024;

#[derive(Clone, Serialize, Default)]
#[serde(rename_all = "camelCase")]
pub struct CaptureEvent {
    /// "shot", "recording", "saving" (2.1.0: stopped, the file is being written), "clip", "failed"; 2.5.0: "shutter" (the
    /// instant cue of a screenshot: the white edge flash and the shutter sound, drawn only in the overlay window, which
    /// Windows leaves out of every capture).
    pub kind: &'static str,
    pub path: Option<String>,
    pub game: Option<String>,
    /// A clip's length, whole seconds.
    pub seconds: Option<u64>,
    /// When the recording started (ms since 1970), for the REC pill's timer.
    pub started_at: Option<u64>,
    /// Core wasn't in front: the overlay above the game shows it, not the main window.
    pub over_game: bool,
    pub message: Option<String>,
    /// Game Bar also listens to the Xbox pad's Share button and its captures are on (Core offers to turn them off).
    pub game_bar_too: bool,
}

struct Config { enabled: bool, folder: Option<PathBuf>, game: Option<String>, page: Option<String> }
static CONFIG: LazyLock<Mutex<Config>> = LazyLock::new(|| Mutex::new(Config { enabled: true, folder: None, game: None, page: None }));

fn config<T>(read: impl FnOnce(&mut Config) -> T) -> T {
    read(&mut CONFIG.lock().unwrap_or_else(|e| e.into_inner()))
}

/// Settings from the page: the button on or off, the folder (None: Videos › Captures), and the name of the game
/// Core is running (the window in front is called by it when it's the game).
/// 3.2.0 (C5): `page`, what Core shows ("Aragami" on a game's page, "Core Search" …), names Core's own screenshots in
/// the capture index (the Media widget's caption); the file itself is still called "Core …".
pub(crate) fn configure(enabled: bool, folder: Option<String>, game: Option<String>, page: Option<String>) {
    // 2.1.0: a run that ended mid-clip left Game Bar's captures off: they go back on (once per run, off this thread).
    static RESTORED: std::sync::Once = std::sync::Once::new();
    RESTORED.call_once(|| { let _ = std::thread::Builder::new().name("core-gamebar-restore".into()).spawn(game_bar::restore_after_crash); });
    config(|c| {
        c.enabled = enabled;
        c.folder = folder.map(PathBuf::from).filter(|path| path.is_absolute());
        c.game = game.map(|name| name.chars().take(120).collect::<String>()).filter(|name| !name.trim().is_empty());
        c.page = page.map(|name| name.chars().filter(|c| !c.is_control()).take(120).collect::<String>()).filter(|name| !name.trim().is_empty());
    });
}

/// 3.2.0 (C5): the name a capture keeps in Core's index: a capture of Core itself takes the page Core showed. Pure.
pub(crate) fn index_name(game: &str, page: Option<&str>) -> String {
    match page { Some(page) if game == "Core" => page.to_owned(), _ => game.to_owned() }
}

// ---- The button ---------------------------------------------------------------------------------------

#[derive(Default)]
struct Button { down: bool, press: u64, stopped: bool, recorded: bool, xbox: bool }
static BUTTON: LazyLock<Mutex<Button>> = LazyLock::new(Default::default);
static PRESSES: AtomicU64 = AtomicU64::new(0);

/// Every tick of the controller loop: whether any pad holds its capture button now, and whether one of them is
/// an Xbox pad (whose Share Game Bar hears too).
pub(crate) fn pad(app: &AppHandle, down: bool, xbox: bool) {
    SDL_DOWN.store(down, Ordering::Release);
    let down = down || PAGE_DOWN.load(Ordering::Acquire);
    {
        let button = BUTTON.lock().unwrap_or_else(|e| e.into_inner());
        if button.down == down { return; }
    }
    edge(app, down, xbox);
}

/// Core 3.4.0 (code check N0015): the controller loop's view and the page's are kept apart, so the loop's "not held" on
/// every tick doesn't end a hold that only the page can see; the button is held while either holds it.
static SDL_DOWN: AtomicBool = AtomicBool::new(false);
static PAGE_DOWN: AtomicBool = AtomicBool::new(false);

/// Core 2.5.0 (controls, shortcuts.rs `create_combination`): another button joined Create, the emulators' Select on a
/// PlayStation pad. This press takes no screenshot and starts no clip. False when there was nothing left to skip (no press,
/// a clip already started or stopped by it).
pub(crate) fn skip_press() -> bool {
    let mut button = BUTTON.lock().unwrap_or_else(|e| e.into_inner());
    if !button.down || button.stopped || button.recorded { return false; }
    button.stopped = true;
    button.press = PRESSES.fetch_add(1, Ordering::Relaxed) + 1; // the hold's timer finds another press and lets go
    true
}

/// The page's own report, for a pad it reads in the browser (rare: SDL reads nearly every pad).
pub(crate) fn button(app: &AppHandle, down: bool) {
    PAGE_DOWN.store(down, Ordering::Release);
    edge(app, down || SDL_DOWN.load(Ordering::Acquire), false);
}

fn edge(app: &AppHandle, down: bool, xbox: bool) {
    let mut button = BUTTON.lock().unwrap_or_else(|e| e.into_inner());
    if button.down == down { return; }
    button.down = down;
    // Core 2.4.0 (the 2.3.0 tour: Share "doesn't work" and the log had no capture lines at all): every press is logged, so
    // the log proves whether the button reached Core (an Xbox pad's Share arrives through GameInput now, guide.rs).
    if down { crate::log::info(&format!("capture: button down xbox={xbox} enabled={}", config(|c| c.enabled))); }
    if !config(|c| c.enabled) { return; }
    // 2.1.0: while a clip is being saved (and a moment after), a press does nothing at all: no new clip, no screenshot.
    // Core 3.4.0: the same while a clip's recorder is still starting.
    if down && (busy_saving() || STARTING.load(Ordering::Acquire)) {
        button.press = PRESSES.fetch_add(1, Ordering::Relaxed) + 1;
        button.stopped = true;
        button.recorded = false;
        crate::log::info("capture: a press while the clip saves, ignored");
        return;
    }
    if down {
        let press = PRESSES.fetch_add(1, Ordering::Relaxed) + 1;
        button.press = press;
        button.xbox = xbox;
        button.recorded = false;
        button.stopped = recording();
        if button.stopped {
            let app = app.clone();
            std::thread::spawn(move || stop_clip(&app));
            return;
        }
        let app = app.clone();
        let _ = std::thread::Builder::new().name("core-capture-hold".into()).spawn(move || {
            std::thread::sleep(HOLD);
            let mut button = BUTTON.lock().unwrap_or_else(|e| e.into_inner());
            if !button.down || button.press != press { return; }
            button.recorded = true;
            let xbox = button.xbox;
            drop(button);
            start_clip(&app, xbox);
        });
    } else if !button.stopped && !button.recorded {
        let (app, xbox) = (app.clone(), button.xbox);
        std::thread::spawn(move || screenshot(&app, xbox));
    }
}

/// The Control Center's Capture item (pads without a capture button): "shot" saves a screenshot after
/// `delay_ms` (time for the panel to leave the screen); "clip" starts a clip, or stops the one running.
pub(crate) fn now(app: &AppHandle, kind: &str, delay_ms: u64) -> Result<(), String> {
    let app = app.clone();
    let kind = kind.to_owned();
    std::thread::spawn(move || {
        std::thread::sleep(Duration::from_millis(delay_ms.min(3000)));
        match kind.as_str() {
            _ if busy_saving() => {}
            "clip" if recording() => stop_clip(&app),
            "clip" => start_clip(&app, false),
            _ => screenshot(&app, false),
        }
    });
    Ok(())
}

// ---- Where captures go ----------------------------------------------------------------------------------

#[cfg(windows)]
pub(crate) fn videos_folder() -> Option<PathBuf> {
    use std::{ffi::OsString, os::windows::ffi::OsStringExt};
    use windows_sys::Win32::{System::Com::CoTaskMemFree, UI::Shell::{FOLDERID_Videos, SHGetKnownFolderPath}};
    let mut raw = std::ptr::null_mut();
    let ok = unsafe { SHGetKnownFolderPath(&FOLDERID_Videos, 0, std::ptr::null_mut(), &mut raw) } == 0;
    let path = (ok && !raw.is_null()).then(|| {
        let len = (0..).take_while(|&i| unsafe { *raw.add(i) } != 0).count();
        PathBuf::from(OsString::from_wide(unsafe { std::slice::from_raw_parts(raw, len) }))
    });
    unsafe { CoTaskMemFree(raw as _) };
    path
}
#[cfg(not(windows))]
pub(crate) fn videos_folder() -> Option<PathBuf> { None }

/// Game Bar's folder (Windows writes there, not Core). Core read it and, before 3.2.0, saved its own captures there too;
/// it's still read in place (captures.rs), so nothing made before disappears.
pub(crate) fn game_bar_folder() -> Option<PathBuf> { videos_folder().map(|videos| videos.join("Captures")) }

/// The folder he picked in Settings, as he picked it (still read for what was saved there before).
pub(crate) fn chosen_folder() -> Option<PathBuf> { config(|c| c.folder.clone()) }

/// Where Core's own captures go. Core 3.2.0, his rule "Nothing should ever be saved to OneDrive": the folder he picked
/// when it isn't in OneDrive, else Core's own folder (%LOCALAPPDATA%\Core\Captures). Never Videos, which OneDrive's
/// folder backup can move.
pub(crate) fn folder() -> Option<PathBuf> {
    chosen_folder().filter(|path| crate::eternal::core_folders::chosen_ok("captures", path)).or_else(crate::eternal::core_folders::captures)
}

/// "2026-12-20 21-12-03", local time, the way Game Bar names its files.
#[cfg(windows)]
fn stamp() -> String {
    let mut now = unsafe { std::mem::zeroed::<windows_sys::Win32::Foundation::SYSTEMTIME>() };
    unsafe { windows_sys::Win32::System::SystemInformation::GetLocalTime(&mut now) };
    format!("{:04}-{:02}-{:02} {:02}-{:02}-{:02}", now.wYear, now.wMonth, now.wDay, now.wHour, now.wMinute, now.wSecond)
}
#[cfg(not(windows))]
fn stamp() -> String { unix_ms().to_string() }

fn unix_ms() -> u64 { SystemTime::now().duration_since(UNIX_EPOCH).map_or(0, |d| d.as_millis() as u64) }

fn file_safe(name: &str) -> String {
    let cleaned: String = name.chars().map(|ch| if r#"<>:"/\|?*"#.contains(ch) || ch.is_control() { ' ' } else { ch }).collect();
    let cleaned = cleaned.split_whitespace().collect::<Vec<_>>().join(" ");
    let cleaned = cleaned.trim_matches('.').chars().take(80).collect::<String>();
    if cleaned.is_empty() { "Core".to_owned() } else { cleaned }
}

fn next_path(game: &str, extension: &str) -> Result<PathBuf, String> {
    let folder = folder().ok_or("There's no folder on this PC to save into")?;
    std::fs::create_dir_all(&folder).map_err(|_| "Couldn't open the captures folder".to_owned())?;
    let base = format!("{} {}", file_safe(game), stamp());
    let mut path = folder.join(format!("{base}.{extension}"));
    let mut n = 2;
    while path.exists() { path = folder.join(format!("{base} ({n}).{extension}")); n += 1; }
    Ok(path)
}

// ---- The index of Core's own captures -------------------------------------------------------------------

#[derive(Clone, Serialize, serde::Deserialize)]
pub(crate) struct Indexed { pub path: String, pub game: String, pub at: u64 }

fn index_file() -> PathBuf { crate::paths::get().data().join("core-captures.json") }
static INDEX: Mutex<()> = Mutex::new(());

pub(crate) fn index() -> Vec<Indexed> {
    let _guard = INDEX.lock().unwrap_or_else(|e| e.into_inner());
    std::fs::read(index_file()).ok().and_then(|bytes| serde_json::from_slice::<Vec<Indexed>>(&bytes).ok()).unwrap_or_default()
}

fn remember(path: &Path, game: &str) {
    let mut list = index();
    let _guard = INDEX.lock().unwrap_or_else(|e| e.into_inner());
    list.retain(|entry| Path::new(&entry.path).exists());
    list.push(Indexed { path: path.to_string_lossy().into_owned(), game: game.to_owned(), at: unix_ms() });
    if list.len() > 20_000 { list.drain(..list.len() - 20_000); }
    if let Ok(bytes) = serde_json::to_vec(&list) {
        let file = index_file();
        let temp = file.with_extension("json.tmp");
        if std::fs::write(&temp, bytes).is_ok() { let _ = std::fs::rename(&temp, &file); }
    }
}

// ---- What is being captured --------------------------------------------------------------------------------

struct Target { game: String, over_game: bool, pid: u32, monitor: isize }

#[cfg(windows)]
fn target() -> Target {
    use windows_sys::Win32::{Graphics::Gdi::{MonitorFromWindow, MONITOR_DEFAULTTONEAREST}, UI::WindowsAndMessaging::{GetForegroundWindow, GetWindowTextW}};
    let window = unsafe { GetForegroundWindow() };
    let monitor = unsafe { MonitorFromWindow(window, MONITOR_DEFAULTTONEAREST) } as isize;
    let pid = super::procs::foreground_pid().unwrap_or(0);
    if super::procs::core_in_front() || window.is_null() {
        return Target { game: "Core".into(), over_game: false, pid: std::process::id(), monitor };
    }
    let game = if crate::launcher::foreground_is_tracked_game(window) { config(|c| c.game.clone()) } else { None }
        .or_else(|| {
            let mut text = [0u16; 256];
            let len = unsafe { GetWindowTextW(window, text.as_mut_ptr(), text.len() as i32) };
            (len > 0).then(|| String::from_utf16_lossy(&text[..len as usize]))
        })
        .unwrap_or_else(|| "Capture".into());
    Target { game, over_game: true, pid, monitor }
}
#[cfg(not(windows))]
fn target() -> Target { Target { game: "Core".into(), over_game: false, pid: 0, monitor: 0 } }

fn allow(app: &AppHandle, path: &Path) { let _ = app.asset_protocol_scope().allow_file(path); }

fn announce(app: &AppHandle, event: CaptureEvent) {
    if event.over_game { overlay::show(app, &event); }
    let _ = app.emit_to("main", EVENT, &event);
    crate::log::info(&format!("capture: {}{}", event.kind, event.message.as_deref().map(|m| format!(" ({m})")).unwrap_or_default()));
}

fn failed(app: &AppHandle, over_game: bool, message: &str) {
    announce(app, CaptureEvent { kind: "failed", over_game, message: Some(message.to_owned()), ..Default::default() });
}

// ---- Screenshots ---------------------------------------------------------------------------------------------

static SHOOTING: AtomicBool = AtomicBool::new(false);

fn screenshot(app: &AppHandle, xbox: bool) {
    if SHOOTING.swap(true, Ordering::AcqRel) { return; }
    // 2.5.0 (2.4.0 tour, "screenshot/video indication is poor"): the cue comes at once, before the picture is even taken.
    // It's drawn in the overlay window only, which Windows leaves out of captures, so the flash is never in the picture.
    let pressed = Instant::now();
    let target = target();
    overlay::shutter(app, target.over_game);
    let cue_ms = pressed.elapsed().as_millis();
    let result = next_path(&target.game, "png").and_then(|path| win::shot(target.monitor, &path).map(|()| path));
    SHOOTING.store(false, Ordering::Release);
    match &result {
        Ok(_) => crate::log::info(&format!("[core:capture] shot cue shown in {cue_ms} ms, saved in {} ms", pressed.elapsed().as_millis())),
        Err(_) => crate::log::info(&format!("[core:capture] shot cue shown in {cue_ms} ms, not saved")),
    }
    match result {
        Ok(path) => {
            remember(&path, &index_name(&target.game, config(|c| c.page.clone()).as_deref()));
            allow(app, &path);
            announce(app, CaptureEvent { kind: "shot", path: Some(path.to_string_lossy().into_owned()), game: Some(target.game),
                over_game: target.over_game, game_bar_too: xbox && game_bar::captures_on(), ..Default::default() });
        }
        Err(message) => failed(app, target.over_game, &message),
    }
}

// ---- Clips -------------------------------------------------------------------------------------------------

struct Recording {
    session: win::Session,
    path: PathBuf,
    game: String,
    started: Instant,
    started_at: u64,
    over_game: bool,
}
static RECORDING: LazyLock<Mutex<Option<Recording>>> = LazyLock::new(Default::default);
static CLIP_SERIAL: AtomicU64 = AtomicU64::new(0);
/// 2.1.0: a stopped clip's file is being written.
static SAVING: AtomicBool = AtomicBool::new(false);
/// 2.1.0: when the last clip finished saving (ms since 1970).
static SAVED_AT: AtomicU64 = AtomicU64::new(0);

/// 2.1.0: saving, or just saved: presses wait.
fn busy_saving() -> bool {
    SAVING.load(Ordering::Acquire) || unix_ms().saturating_sub(SAVED_AT.load(Ordering::Acquire)) < AFTER_SAVE.as_millis() as u64
}

pub(crate) fn recording() -> bool { RECORDING.lock().unwrap_or_else(|e| e.into_inner()).is_some() }

/// The REC pill's start time, while a clip is recording.
pub(crate) fn recording_since() -> Option<u64> { RECORDING.lock().unwrap_or_else(|e| e.into_inner()).as_ref().map(|r| r.started_at) }

/// Core 3.4.0: a clip's recorder is starting (up to several seconds). RECORDING is not held meanwhile, so the controller loop
/// and the REC pill's readers never wait on Windows; presses in that time are ignored.
static STARTING: AtomicBool = AtomicBool::new(false);

struct Starting;
impl Drop for Starting { fn drop(&mut self) { STARTING.store(false, Ordering::Release); } }

fn start_clip(app: &AppHandle, xbox: bool) {
    {
        let slot = RECORDING.lock().unwrap_or_else(|e| e.into_inner());
        if slot.is_some() || busy_saving() { return; }
        if STARTING.swap(true, Ordering::AcqRel) { return; }
    }
    let _starting = Starting;
    let target = target();
    // 2.1.0: one recorder at a time. Game Bar hears an Xbox pad's Share button too; its captures rest while Core records.
    let game_bar_was_on = game_bar::pause_for_clip();
    let started = next_path(&target.game, "mp4")
        .and_then(|path| win::Session::start(target.monitor, target.pid, &path).map(|session| (path, session)));
    let (path, session) = match started {
        Ok(started) => started,
        Err(message) => {
            if game_bar_was_on { game_bar::resume_after_clip(); }
            return failed(app, target.over_game, &message);
        }
    };
    let started_at = unix_ms();
    let mut slot = RECORDING.lock().unwrap_or_else(|e| e.into_inner());
    *slot = Some(Recording { session, path, game: target.game.clone(), started: Instant::now(), started_at, over_game: target.over_game });
    drop(slot);
    announce(app, CaptureEvent { kind: "recording", game: Some(target.game), started_at: Some(started_at), over_game: target.over_game,
        game_bar_too: xbox && !game_bar_was_on && game_bar::captures_on(), ..Default::default() });
    // A clip ends by itself after half an hour, and the overlay follows Core in and out of the front meanwhile.
    let serial = CLIP_SERIAL.fetch_add(1, Ordering::Relaxed) + 1;
    let app = app.clone();
    std::thread::spawn(move || loop {
        std::thread::sleep(Duration::from_millis(500));
        if CLIP_SERIAL.load(Ordering::Relaxed) != serial { break; }
        let state = RECORDING.lock().unwrap_or_else(|e| e.into_inner()).as_ref().map(|r| (r.started.elapsed() >= LONGEST_CLIP, r.session.ended()));
        match state {
            None => break,
            Some((true, _)) => { stop_clip(&app); break; }
            // Core 3.4.0 (code check N0012): the recorder stopped by itself (a mode change it couldn't follow, a full disk):
            // the clip is saved now, at the length it really has, instead of the REC pill counting on.
            Some((_, true)) => { crate::log::warn("capture: the recorder stopped by itself; saving the clip as it is"); stop_clip(&app); break; }
            Some((false, false)) => overlay::follow(&app),
        }
    });
}

fn stop_clip(app: &AppHandle) {
    // Saving starts before the slot empties, so no press in between can start a new clip.
    SAVING.store(true, Ordering::Release);
    let Some(recording) = RECORDING.lock().unwrap_or_else(|e| e.into_inner()).take() else {
        SAVING.store(false, Ordering::Release);
        return;
    };
    CLIP_SERIAL.fetch_add(1, Ordering::Relaxed);
    let seconds = recording.started.elapsed().as_secs();
    let over_game = !super::procs::core_in_front();
    // The REC chip turns into "Saving" at once.
    announce(app, CaptureEvent { kind: "saving", game: Some(recording.game.clone()), seconds: Some(seconds), over_game: over_game || recording.over_game,
        ..Default::default() });
    let finished = recording.session.finish();
    game_bar::resume_after_clip();
    let size = std::fs::metadata(&recording.path).map_or(0, |meta| meta.len());
    let outcome = match finished {
        Ok(stats) if recording.path.is_file() && stats.frames > 0 && size >= EMPTY_CLIP => {
            if let Some(problem) = &stats.problem { crate::log::info(&format!("capture: the clip saved, after a problem: {problem}")); }
            crate::log::info(&format!("capture: clip saved, {} frames, {} KB, {}", stats.frames, size / 1024, stats.how));
            remember(&recording.path, &index_name(&recording.game, config(|c| c.page.clone()).as_deref()));
            allow(app, &recording.path);
            announce(app, CaptureEvent { kind: "clip", path: Some(recording.path.to_string_lossy().into_owned()), game: Some(recording.game),
                seconds: Some(seconds), over_game, ..Default::default() });
            None
        }
        Ok(stats) => {
            crate::log::warn(&format!("capture: the clip came out empty ({} frames, {} bytes, {}; {})", stats.frames, size, stats.how,
                stats.problem.as_deref().unwrap_or("no error from Windows")));
            Some(if stats.frames == 0 { "Windows sent no picture, so the clip came out blank" } else { "The clip came out blank" })
        }
        Err(message) => {
            crate::log::warn(&format!("capture: the clip didn't finish ({message})"));
            Some("The clip didn't finish saving")
        }
    };
    if let Some(reason) = outcome {
        // Core's own empty file goes to the Recycle Bin rather than sitting in Media as a 1 KB clip.
        let message = if recording.path.is_file() && super::captures::recycle_own(&recording.path).is_ok() {
            format!("{reason}. It's in the Recycle Bin.")
        } else { format!("{reason}.") };
        failed(app, over_game || recording.over_game, &message);
    }
    SAVED_AT.store(unix_ms(), Ordering::Release);
    SAVING.store(false, Ordering::Release);
}

// ---- Quick Resume's picture (2.5.0) ---------------------------------------------------------------------------

/// Core 2.5.0 (2.4.0 tour, "it should screenshot where you suspended in quick resume"): a picture of a game's own window
/// just before Quick Resume freezes it, for the game page's "Where you left off", the Resume screen and the Quick Resume
/// page. Taken like a screenshot (16-bit and tone mapped on an HDR screen) but of the game's window only, so Core's own
/// panels over it never show; kept where resume.rs puts it, never in the captures folder or Media's list. A game in
/// exclusive full screen gives no window picture: then the screen's picture, only while the game is the window in front.
/// Says how it was taken.
pub(crate) fn resume_picture(window: isize, pids: &[u32], path: &Path) -> Result<&'static str, String> {
    match win::window_shot(window, path) {
        Ok(how) => Ok(how),
        Err(window_error) => {
            let front = super::procs::foreground_pid().is_some_and(|pid| pids.contains(&pid));
            if !front { return Err(format!("{window_error}; the game wasn't in front for a picture of the screen")); }
            win::shot(win::screen_of(window), path).map(|()| "the screen, the game in front")
        }
    }
}

// Core 2.4.0: HDR screenshots tone mapped to SDR (his 2.3.0 tour, "blown out, too bright"); kept beside this file so the
// shared module list in mod.rs doesn't change.
#[path = "capture_hdr.rs"]
mod hdr;

// ---- Windows Graphics Capture, through windows-capture -------------------------------------------------------

#[cfg(windows)]
mod win {
    use super::*;
    use windows_capture::{
        capture::{CaptureControl, Context, GraphicsCaptureApiHandler},
        encoder::{AudioSettingsBuilder, ContainerSettingsBuilder, ImageFormat, VideoEncoder, VideoSettingsBuilder, VideoSettingsSubType},
        frame::Frame,
        graphics_capture_api::InternalCaptureControl,
        monitor::Monitor,
        settings::{ColorFormat, CursorCaptureSettings, DirtyRegionSettings, DrawBorderSettings, MinimumUpdateIntervalSettings,
            SecondaryWindowSettings, Settings},
    };

    type Failure = Box<dyn std::error::Error + Send + Sync>;

    fn monitor(handle: isize) -> Monitor {
        if handle != 0 { Monitor::from_raw_hmonitor(handle as *mut std::ffi::c_void) } else { Monitor::primary().unwrap_or(Monitor::from_raw_hmonitor(std::ptr::null_mut())) }
    }

    /// Windows 11 draws no yellow border and no cursor when asked; older builds refuse the request, so the
    /// second try leaves both as Windows has them.
    fn settings<F>(handle: isize, flags: F, plain: bool) -> Settings<F, Monitor> { settings_in(handle, flags, plain, ColorFormat::Bgra8) }

    /// 2.4.0: the same, in a chosen pixel format (16-bit float for an HDR screenshot).
    fn settings_in<F>(handle: isize, flags: F, plain: bool, color: ColorFormat) -> Settings<F, Monitor> {
        Settings::new(monitor(handle),
            if plain { CursorCaptureSettings::Default } else { CursorCaptureSettings::WithoutCursor },
            if plain { DrawBorderSettings::Default } else { DrawBorderSettings::WithoutBorder },
            SecondaryWindowSettings::Default, MinimumUpdateIntervalSettings::Default, DirtyRegionSettings::Default,
            color, flags)
    }

    // -- one picture

    /// `hdr`: the screen's SDR white in nits when the picture is taken in 16-bit float and tone mapped (2.4.0).
    struct Shot { path: PathBuf, hdr: Option<f32>, done: Option<std::sync::mpsc::Sender<Result<(), String>>> }

    impl GraphicsCaptureApiHandler for Shot {
        type Flags = (PathBuf, Option<f32>, std::sync::mpsc::Sender<Result<(), String>>);
        type Error = Failure;
        fn new(ctx: Context<Self::Flags>) -> Result<Self, Self::Error> {
            Ok(Self { path: ctx.flags.0, hdr: ctx.flags.1, done: Some(ctx.flags.2) })
        }
        fn on_frame_arrived(&mut self, frame: &mut Frame, control: InternalCaptureControl) -> Result<(), Self::Error> {
            if let Some(done) = self.done.take() {
                let saved = match self.hdr {
                    Some(white) => save_hdr_frame(frame, &self.path, white),
                    None => frame.save_as_image(&self.path, ImageFormat::Png).map_err(|error| format!("{error}")),
                };
                let _ = done.send(saved);
            }
            control.stop();
            Ok(())
        }
    }

    /// 2.4.0: a 16-bit float scRGB picture, tone mapped to SDR and saved as a PNG (capture_hdr.rs).
    fn save_hdr_frame(frame: &mut Frame, path: &Path, white: f32) -> Result<(), String> {
        let mut buffer = frame.buffer().map_err(|error| format!("{error}"))?;
        if !matches!(buffer.color_format(), ColorFormat::Rgba16F) {
            return buffer.save_as_image(path, ImageFormat::Png).map_err(|error| format!("{error}"));
        }
        let (width, height, pitch) = (buffer.width(), buffer.height(), buffer.row_pitch() as usize);
        let rgba = hdr::tone_map_rgba16f(buffer.as_raw_buffer(), width as usize, height as usize, pitch, white);
        hdr::save_png(path, &rgba, width, height)
    }

    /// Windows Graphics Capture refused to start once: Core goes straight to Desktop Duplication from then on.
    static WGC_REFUSED: AtomicBool = AtomicBool::new(false);

    fn refused(error: &dyn std::fmt::Debug) {
        if !WGC_REFUSED.swap(true, Ordering::AcqRel) {
            crate::log::warn(&format!("capture: Windows Graphics Capture won't start ({error:?}); using DXGI Desktop Duplication"));
        }
    }

    enum Wgc { Refused, NoPicture(String), Failed(String) }

    fn wgc_shot(handle: isize, path: &Path, hdr: Option<f32>) -> Result<(), Wgc> {
        let color = if hdr.is_some() { ColorFormat::Rgba16F } else { ColorFormat::Bgra8 };
        for plain in [false, true] {
            let (sender, receiver) = std::sync::mpsc::channel();
            let control = match Shot::start_free_threaded(settings_in(handle, (path.to_owned(), hdr, sender), plain, color)) {
                Ok(control) => control,
                Err(error) => { if plain { refused(&error); return Err(Wgc::Refused); } continue; }
            };
            let result = receiver.recv_timeout(Duration::from_secs(4));
            let _ = control.stop();
            return match result {
                Ok(Ok(())) if path.is_file() => Ok(()),
                Ok(Ok(())) => Err(Wgc::Failed("The screenshot didn't save".into())),
                Ok(Err(error)) => Err(Wgc::Failed(format!("The screenshot didn't save ({error})"))),
                Err(_) => Err(Wgc::NoPicture("Windows gave no picture (protected content, or a game in exclusive full screen)".into())),
            };
        }
        Err(Wgc::Refused)
    }

    pub(super) fn shot(handle: isize, path: &Path) -> Result<(), String> {
        // 2.4.0: an HDR screen is taken in 16-bit float and tone mapped; if that fails, the 8-bit picture as before.
        let light = hdr::screen_light(handle);
        let white = light.filter(|light| light.hdr).map(|light| light.white_nits);
        if let Some(white) = white {
            crate::log::info(&format!("[core:capture] the screen is in HDR (SDR white {white:.0} nits): screenshot in 16-bit, tone mapped to SDR"));
            match shot_with(handle, path, Some(white)) {
                Ok(()) => return Ok(()),
                Err(message) => crate::log::warn(&format!("[core:capture] HDR screenshot failed ({message}); taking it in 8-bit")),
            }
        } else if light.is_none() {
            crate::log::info("[core:capture] couldn't read the screen's HDR state; screenshot in 8-bit");
        }
        shot_with(handle, path, None)
    }

    fn shot_with(handle: isize, path: &Path, hdr: Option<f32>) -> Result<(), String> {
        if WGC_REFUSED.load(Ordering::Acquire) { return dxgi::shot(handle, path, hdr); }
        match wgc_shot(handle, path, hdr) {
            Ok(()) => Ok(()),
            Err(Wgc::Refused) => dxgi::shot(handle, path, hdr),
            // No frame from Windows Graphics Capture: the older copy sometimes still sees the screen.
            Err(Wgc::NoPicture(message)) => dxgi::shot(handle, path, hdr).map_err(|_| message),
            Err(Wgc::Failed(message)) => Err(message),
        }
    }

    /// 2.5.0: the screen a window is on (for the HDR check and the fallback picture).
    pub(super) fn screen_of(window: isize) -> isize {
        use windows_sys::Win32::Graphics::Gdi::{MonitorFromWindow, MONITOR_DEFAULTTONEAREST};
        unsafe { MonitorFromWindow(window as windows_sys::Win32::Foundation::HWND, MONITOR_DEFAULTTONEAREST) as isize }
    }

    /// 2.5.0: one picture of a window through Windows Graphics Capture (Quick Resume's picture). 2.5 s for the first
    /// frame: suspending shouldn't wait on a window that never draws.
    pub(super) fn window_shot(window: isize, path: &Path) -> Result<&'static str, String> {
        if window == 0 { return Err("its window wasn't found".into()); }
        let white = hdr::screen_light(screen_of(window)).filter(|light| light.hdr).map(|light| light.white_nits);
        let color = if white.is_some() { ColorFormat::Rgba16F } else { ColorFormat::Bgra8 };
        for plain in [false, true] {
            let (sender, receiver) = std::sync::mpsc::channel();
            let item = windows_capture::window::Window::from_raw_hwnd(window as *mut std::ffi::c_void);
            let settings = Settings::new(item,
                if plain { CursorCaptureSettings::Default } else { CursorCaptureSettings::WithoutCursor },
                if plain { DrawBorderSettings::Default } else { DrawBorderSettings::WithoutBorder },
                SecondaryWindowSettings::Default, MinimumUpdateIntervalSettings::Default, DirtyRegionSettings::Default,
                color, (path.to_owned(), white, sender));
            let control = match Shot::start_free_threaded(settings) {
                Ok(control) => control,
                Err(error) => { if plain { return Err(format!("Windows wouldn't capture its window ({error:?})")); } continue; }
            };
            let result = receiver.recv_timeout(Duration::from_millis(2500));
            let _ = control.stop();
            return match result {
                Ok(Ok(())) if path.is_file() => Ok(if white.is_some() { "its window, HDR tone mapped" } else { "its window" }),
                Ok(Ok(())) => Err("the picture didn't save".into()),
                Ok(Err(error)) => Err(format!("the picture didn't save ({error})")),
                Err(_) => Err("its window gave no picture in time (exclusive full screen, or protected)".into()),
            };
        }
        Err("Windows wouldn't capture its window".into())
    }

    // -- a clip, with the game's own sound

    /// 48 kHz, 16-bit stereo, as the encoder's default AAC settings expect.
    const RATE: u64 = 48_000;
    const FRAME_BYTES: usize = 4;

    pub(super) struct Clip {
        encoder: Option<VideoEncoder>,
        sound: Arc<Mutex<Vec<u8>>>,
        sent_frames: u64,
        started: Option<Instant>,
        error: Option<String>,
        /// 2.1.0: pictures the encoder took, read from outside (the first-picture watch and the clip's end).
        frames: Arc<AtomicU64>,
    }

    pub(super) struct ClipFlags { path: PathBuf, width: u32, height: u32, sound: Arc<Mutex<Vec<u8>>>, frames: Arc<AtomicU64> }

    /// 2.1.0: how a clip ended: the pictures it has, how it was recorded, and the first problem on the way, if any.
    pub(in super::super) struct Finished { pub frames: u64, pub how: &'static str, pub problem: Option<String> }

    /// Windows Graphics Capture started but sent no picture in time once: clips use Desktop Duplication from then on.
    static WGC_SILENT: AtomicBool = AtomicBool::new(false);
    /// How long Windows Graphics Capture has to deliver a clip's first picture.
    const FIRST_PICTURE: Duration = Duration::from_secs(2);

    impl GraphicsCaptureApiHandler for Clip {
        type Flags = ClipFlags;
        type Error = Failure;
        fn new(ctx: Context<Self::Flags>) -> Result<Self, Self::Error> {
            let flags = ctx.flags;
            // H.264 plays everywhere (phones, Discord, browsers); 4K gets a little more room than 1080p.
            let bitrate = if flags.width * flags.height > 2_100_000 { 40_000_000 } else { 16_000_000 };
            let encoder = VideoEncoder::new(
                VideoSettingsBuilder::new(flags.width, flags.height).sub_type(VideoSettingsSubType::H264).bitrate(bitrate).frame_rate(60),
                AudioSettingsBuilder::new(),
                ContainerSettingsBuilder::new(),
                &flags.path,
            )?;
            Ok(Self { encoder: Some(encoder), sound: flags.sound, sent_frames: 0, started: None, error: None, frames: flags.frames })
        }
        fn on_frame_arrived(&mut self, frame: &mut Frame, _control: InternalCaptureControl) -> Result<(), Self::Error> {
            let Some(encoder) = self.encoder.as_mut() else { return Ok(()) };
            if let Err(error) = encoder.send_frame(frame) {
                if self.error.is_none() { crate::log::warn(&format!("capture: the encoder refused a picture ({error})")); }
                self.error.get_or_insert(format!("{error}"));
                return Ok(());
            }
            self.frames.fetch_add(1, Ordering::Relaxed);
            let started = *self.started.get_or_insert_with(Instant::now);
            if let Err(error) = pump_sound(encoder, &self.sound, &mut self.sent_frames, started) { self.error.get_or_insert(error); }
            Ok(())
        }
    }

    /// The game's sound as it came; silence where Windows sent none, so sound and picture stay together.
    fn pump_sound(encoder: &mut VideoEncoder, sound: &Mutex<Vec<u8>>, sent_frames: &mut u64, started: Instant) -> Result<(), String> {
        let mut bytes = std::mem::take(&mut *sound.lock().unwrap_or_else(|e| e.into_inner()));
        let have = *sent_frames + (bytes.len() / FRAME_BYTES) as u64;
        let due = started.elapsed().as_millis() as u64 * RATE / 1000;
        if have + RATE / 10 < due {
            let missing = (due - RATE / 20 - have) as usize * FRAME_BYTES;
            bytes.splice(0..0, std::iter::repeat_n(0u8, missing));
        }
        if bytes.is_empty() { return Ok(()); }
        *sent_frames += (bytes.len() / FRAME_BYTES) as u64;
        encoder.send_audio_buffer(&bytes, 0).map_err(|error| format!("{error}"))
    }

    pub(super) enum Session {
        Wgc { control: CaptureControl<Clip, Failure>, sound_stop: Arc<AtomicBool>, frames: Arc<AtomicU64> },
        Dxgi(dxgi::Recorder),
    }

    impl Session {
        pub(super) fn start(handle: isize, pid: u32, path: &Path) -> Result<Self, String> {
            if WGC_REFUSED.load(Ordering::Acquire) || WGC_SILENT.load(Ordering::Acquire) {
                return dxgi::Recorder::start(handle, pid, path).map(Session::Dxgi);
            }
            let screen = monitor(handle);
            // The encoder's size; a picture of another size (DPI, HDR surfaces) is padded to it by windows-capture.
            let (width, height) = (screen.width().unwrap_or(1920) & !1, screen.height().unwrap_or(1080) & !1);
            let sound = Arc::new(Mutex::new(Vec::new()));
            let sound_stop = Arc::new(AtomicBool::new(false));
            let mut last = None;
            for plain in [false, true] {
                let frames = Arc::new(AtomicU64::new(0));
                let flags = ClipFlags { path: path.to_owned(), width, height, sound: sound.clone(), frames: frames.clone() };
                match Clip::start_free_threaded(settings(handle, flags, plain)) {
                    Ok(control) => {
                        // 2.1.0: the first picture must arrive, or the clip would be an empty file.
                        let deadline = Instant::now() + FIRST_PICTURE;
                        while frames.load(Ordering::Relaxed) == 0 && Instant::now() < deadline { std::thread::sleep(Duration::from_millis(50)); }
                        if frames.load(Ordering::Relaxed) > 0 {
                            listen_in_background(pid, sound.clone(), sound_stop.clone());
                            return Ok(Session::Wgc { control, sound_stop, frames });
                        }
                        let callback = control.callback();
                        let _ = control.stop();
                        let reason = {
                            let mut clip = callback.lock();
                            // Drop the encoder so its file can go (only the empty file it opened for this clip).
                            drop(clip.encoder.take());
                            clip.error.take()
                        };
                        let _ = std::fs::remove_file(path);
                        if !WGC_SILENT.swap(true, Ordering::AcqRel) {
                            crate::log::warn(&format!("capture: Windows Graphics Capture sent no picture in {} s ({}); clips use DXGI Desktop Duplication",
                                FIRST_PICTURE.as_secs(), reason.as_deref().unwrap_or("no error")));
                        }
                        return dxgi::Recorder::start(handle, pid, path).map(Session::Dxgi);
                    }
                    Err(error) => last = Some(error),
                }
            }
            let _ = std::fs::remove_file(path); // only the empty file the encoder may have opened for this clip
            if let Some(error) = last { refused(&error); }
            dxgi::Recorder::start(handle, pid, path).map(Session::Dxgi)
        }

        /// Core 3.4.0 (code check N0012): Desktop Duplication's thread breaks off on an error; Windows Graphics Capture
        /// keeps trying each picture, so it never counts as ended here.
        pub(super) fn ended(&self) -> bool { matches!(self, Session::Dxgi(recorder) if recorder.ended()) }

        pub(super) fn finish(self) -> Result<Finished, String> {
            let (control, sound_stop, frames) = match self {
                Session::Dxgi(recorder) => return recorder.finish(),
                Session::Wgc { control, sound_stop, frames } => (control, sound_stop, frames),
            };
            sound_stop.store(true, Ordering::Release);
            let callback = control.callback();
            let stopped = control.stop().map_err(|error| format!("{error}"));
            let mut clip = callback.lock();
            let finished = clip.encoder.take().map(|encoder| encoder.finish().map_err(|error| format!("{error}"))).unwrap_or(Ok(()));
            let problem = clip.error.take();
            drop(clip);
            if let Some(error) = &problem { crate::log::info(&format!("capture: while recording: {error}")); }
            stopped.and(finished).map_err(|error| format!("The clip didn't finish ({error})"))?;
            Ok(Finished { frames: frames.load(Ordering::Relaxed), how: "Windows Graphics Capture", problem })
        }
    }

    fn listen_in_background(pid: u32, sound: Arc<Mutex<Vec<u8>>>, stop: Arc<AtomicBool>) {
        let _ = std::thread::Builder::new().name("core-capture-sound".into())
            .spawn(move || if let Err(error) = listen(pid, &sound, &stop) {
                crate::log::info(&format!("capture: the clip has no sound ({error})"));
            });
    }

    // -- DXGI Desktop Duplication: the older screen copy, for when Windows Graphics Capture won't start

    mod dxgi {
        use super::*;
        use windows_capture::dxgi_duplication_api::{DxgiDuplicationApi, DxgiDuplicationFormat, Error as DupError};

        const FORMATS: [DxgiDuplicationFormat; 1] = [DxgiDuplicationFormat::Bgra8];
        /// Thirty pictures a second: each one is a full copy of the screen through the processor.
        const GAP: Duration = Duration::from_millis(33);

        fn open(handle: isize) -> Result<DxgiDuplicationApi, String> {
            DxgiDuplicationApi::new_options(monitor(handle), &FORMATS).map_err(|error| {
                crate::log::warn(&format!("capture: DXGI Desktop Duplication won't start either ({error:?})"));
                "Windows wouldn't copy the screen".to_owned()
            })
        }

        enum Step { Frame(Result<(), String>), Again, Lost, Failed(DupError) }

        /// 2.4.0: an HDR screen also offers 16-bit float, which Windows then gives as scRGB.
        const HDR_FORMATS: [DxgiDuplicationFormat; 2] = [DxgiDuplicationFormat::Rgba16F, DxgiDuplicationFormat::Bgra8];

        /// One picture; `hdr` is the screen's SDR white in nits when it's in HDR (the picture is then tone mapped).
        pub(super) fn shot(handle: isize, path: &Path, hdr: Option<f32>) -> Result<(), String> {
            let formats: &[DxgiDuplicationFormat] = if hdr.is_some() { &HDR_FORMATS } else { &FORMATS };
            let mut duplication = DxgiDuplicationApi::new_options(monitor(handle), formats).map_err(|error| {
                crate::log::warn(&format!("capture: DXGI Desktop Duplication won't start either ({error:?})"));
                "Windows wouldn't copy the screen".to_owned()
            })?;
            let deadline = Instant::now() + Duration::from_secs(3);
            let mut frames = 0;
            loop {
                let step = match duplication.acquire_next_frame(200) {
                    Ok(mut frame) => {
                        frames += 1;
                        // A frame can carry only the pointer's move and no picture yet.
                        if frame.frame_info().LastPresentTime == 0 && frames < 4 && Instant::now() < deadline { Step::Again }
                        else if let (Some(white), DxgiDuplicationFormat::Rgba16F) = (hdr, frame.format()) { Step::Frame(save_hdr(&mut frame, path, white)) }
                        else { Step::Frame(frame.save_as_image(path, ImageFormat::Png).map_err(|error| format!("The screenshot didn't save ({error})"))) }
                    }
                    Err(DupError::Timeout) => Step::Again,
                    Err(DupError::AccessLost) => Step::Lost,
                    Err(error) => Step::Failed(error),
                };
                match step {
                    Step::Frame(result) => return result.and_then(|()| if path.is_file() { Ok(()) } else { Err("The screenshot didn't save".into()) }),
                    Step::Failed(error) => {
                        crate::log::warn(&format!("capture: DXGI Desktop Duplication failed ({error:?})"));
                        return Err("Windows wouldn't copy the screen".into());
                    }
                    _ if Instant::now() >= deadline => return Err("Windows gave no picture (protected content, or a game in exclusive full screen)".into()),
                    Step::Again => {}
                    Step::Lost => duplication = duplication.recreate_options(formats).map_err(|error| {
                        crate::log::warn(&format!("capture: DXGI Desktop Duplication lost the screen ({error:?})"));
                        "Windows stopped copying the screen".to_owned()
                    })?,
                }
            }
        }

        /// 2.4.0: a 16-bit float scRGB duplication frame, tone mapped and saved as a PNG.
        fn save_hdr(frame: &mut windows_capture::dxgi_duplication_api::DxgiDuplicationFrame<'_>, path: &Path, white: f32) -> Result<(), String> {
            let mut buffer = frame.buffer().map_err(|error| format!("The screenshot didn't save ({error:?})"))?;
            let (width, height, pitch) = (buffer.width(), buffer.height(), buffer.row_pitch() as usize);
            let rgba = hdr::tone_map_rgba16f(buffer.as_raw_buffer(), width as usize, height as usize, pitch, white);
            hdr::save_png(path, &rgba, width, height)
        }

        /// The picture in the encoder's layout: BGRA, rows from the bottom up, cut to even sides.
        fn copy_into(frame: &mut windows_capture::dxgi_duplication_api::DxgiDuplicationFrame<'_>, width: u32, height: u32, out: &mut Vec<u8>)
            -> Result<(), DupError> {
            let mut buffer = frame.buffer()?;
            let pitch = buffer.row_pitch() as usize;
            // Core 3.4.0: rows keep the encoder's own stride, so a screen that dropped to a smaller mode mid-clip fills the
            // top-left of the picture with black around it instead of packing short rows into long ones (garbled clip).
            let stride = width as usize * 4;
            let (full_height, copied_width, copied_height) =
                (height as usize, width.min(buffer.width()) as usize, height.min(buffer.height()) as usize);
            let row = copied_width * 4;
            if out.len() != stride * full_height || copied_width < width as usize || copied_height < full_height {
                out.clear();
                out.resize(stride * full_height, 0);
            }
            let raw = buffer.as_raw_buffer();
            for y in 0..copied_height {
                let from = y * pitch;
                if from + row > raw.len() { break; }
                let to = (full_height - 1 - y) * stride;
                out[to..to + row].copy_from_slice(&raw[from..from + row]);
            }
            Ok(())
        }

        pub(in super::super) struct Recorder { stop: Arc<AtomicBool>, thread: Option<std::thread::JoinHandle<Result<Finished, String>>> }

        impl Recorder {
            pub(super) fn start(handle: isize, pid: u32, path: &Path) -> Result<Self, String> {
                let stop = Arc::new(AtomicBool::new(false));
                let (ready, started) = std::sync::mpsc::channel::<Result<(), String>>();
                let (flag, path) = (stop.clone(), path.to_owned());
                let thread = std::thread::Builder::new().name("core-capture-dxgi".into())
                    .spawn(move || record(handle, pid, &path, &flag, ready))
                    .map_err(|_| "Windows wouldn't record the screen".to_owned())?;
                match started.recv_timeout(Duration::from_secs(6)) {
                    Ok(Ok(())) => {
                        crate::log::info("capture: recording through DXGI Desktop Duplication");
                        Ok(Self { stop, thread: Some(thread) })
                    }
                    Ok(Err(message)) => { let _ = thread.join(); Err(message) }
                    Err(_) => { stop.store(true, Ordering::Release); Err("Windows wouldn't record the screen".into()) }
                }
            }

            /// The recording thread ended without being asked (it broke off on an error).
            pub(super) fn ended(&self) -> bool { self.thread.as_ref().is_some_and(|thread| thread.is_finished()) }

            pub(super) fn finish(mut self) -> Result<Finished, String> {
                self.stop.store(true, Ordering::Release);
                match self.thread.take().map(|thread| thread.join()) {
                    Some(Ok(result)) => result,
                    Some(Err(_)) => Err("The clip didn't finish".into()),
                    None => Ok(Finished { frames: 0, how: "DXGI Desktop Duplication", problem: None }),
                }
            }
        }

        impl Drop for Recorder {
            fn drop(&mut self) { self.stop.store(true, Ordering::Release); }
        }

        fn record(handle: isize, pid: u32, path: &Path, stop: &AtomicBool, ready: std::sync::mpsc::Sender<Result<(), String>>) -> Result<Finished, String> {
            let fail = |message: String| { let _ = ready.send(Err(message.clone())); Err(message) };
            let mut duplication = match open(handle) { Ok(duplication) => duplication, Err(message) => return fail(message) };
            // The first picture gives the size and starts the clip.
            let mut picture = Vec::new();
            let deadline = Instant::now() + Duration::from_secs(3);
            let (width, height) = loop {
                match duplication.acquire_next_frame(200) {
                    Ok(mut frame) => {
                        let (width, height) = (frame.width() & !1, frame.height() & !1);
                        if let Err(error) = copy_into(&mut frame, width, height, &mut picture) {
                            crate::log::warn(&format!("capture: DXGI Desktop Duplication gave no picture ({error:?})"));
                            return fail("Windows gave no picture".into());
                        }
                        break (width, height);
                    }
                    Err(DupError::Timeout) if Instant::now() < deadline => continue,
                    Err(error) => {
                        crate::log::warn(&format!("capture: DXGI Desktop Duplication gave no picture ({error:?})"));
                        return fail("Windows gave no picture (protected content, or a game in exclusive full screen)".into());
                    }
                }
            };
            let bitrate = if width * height > 2_100_000 { 40_000_000 } else { 16_000_000 };
            let _ = std::fs::remove_file(path); // only an empty file left by a refused Windows Graphics Capture start
            let mut encoder = match VideoEncoder::new(
                VideoSettingsBuilder::new(width, height).sub_type(VideoSettingsSubType::H264).bitrate(bitrate).frame_rate(30),
                AudioSettingsBuilder::new(), ContainerSettingsBuilder::new(), path) {
                Ok(encoder) => encoder,
                Err(error) => {
                    crate::log::warn(&format!("capture: the encoder didn't start ({error:?})"));
                    return fail("Windows' video encoder didn't start".into());
                }
            };
            let sound = Arc::new(Mutex::new(Vec::new()));
            let sound_stop = Arc::new(AtomicBool::new(false));
            listen_in_background(pid, sound.clone(), sound_stop.clone());
            let _ = ready.send(Ok(()));

            let started = Instant::now();
            let mut sent_frames = 0u64;
            let mut pictures = 0u64;
            let mut next = started;
            let mut problem: Option<String> = None;
            while !stop.load(Ordering::Acquire) {
                let now = Instant::now();
                if next > now { std::thread::sleep(next - now); }
                next += GAP;
                if next < Instant::now() { next = Instant::now() + GAP; } // fell behind: skip, don't burst
                // The newest picture of the screen, or the last one if nothing changed.
                let lost = match duplication.acquire_next_frame(0) {
                    Ok(mut frame) => {
                        if frame.frame_info().LastPresentTime != 0 {
                            if let Err(error) = copy_into(&mut frame, width, height, &mut picture) { problem.get_or_insert(format!("{error:?}")); }
                        }
                        false
                    }
                    Err(DupError::Timeout) => false,
                    Err(DupError::AccessLost) => true,
                    Err(error) => { problem.get_or_insert(format!("{error:?}")); break; }
                };
                if lost {
                    // A mode change or a full-screen switch: copy again from the new screen.
                    match duplication.recreate_options(&FORMATS) {
                        Ok(again) => duplication = again,
                        Err(error) => { problem.get_or_insert(format!("{error:?}")); break; }
                    }
                }
                let at = (started.elapsed().as_nanos() / 100) as i64;
                // The buffer must be the encoder's exact size (copy_into keeps it so; this only covers no picture yet).
                let expected = width as usize * height as usize * 4;
                if picture.len() != expected { picture.resize(expected, 0); }
                if let Err(error) = encoder.send_frame_buffer(&picture, at) {
                    crate::log::warn(&format!("capture: the encoder refused a picture ({error})"));
                    problem.get_or_insert(format!("{error}"));
                    break;
                }
                pictures += 1;
                if let Err(error) = pump_sound(&mut encoder, &sound, &mut sent_frames, started) { problem.get_or_insert(error); }
            }
            sound_stop.store(true, Ordering::Release);
            if let Some(problem) = &problem { crate::log::info(&format!("capture: while recording (Desktop Duplication): {problem}")); }
            encoder.finish().map_err(|error| format!("The clip didn't finish ({error})"))?;
            Ok(Finished { frames: pictures, how: "DXGI Desktop Duplication", problem })
        }
    }

    /// The sound of the program in front (and the programs it started), never Core's own.
    fn listen(pid: u32, sound: &Arc<Mutex<Vec<u8>>>, stop: &AtomicBool) -> Result<(), wasapi::WasapiError> {
        if pid == 0 || pid == std::process::id() { return Ok(()); }
        let initialized = wasapi::initialize_mta().is_ok();
        let result = (|| {
            let format = wasapi::WaveFormat::new(16, 16, wasapi::SampleType::Int, RATE as usize, 2, None);
            let mut client = wasapi::AudioClient::new_application_loopback_client(pid, true)?;
            client.initialize_client(&format, wasapi::Direction::Capture,
                wasapi::StreamMode::EventsShared { autoconvert: true, buffer_duration_hns: 0 }, None)?;
            let event = client.set_get_eventhandle()?;
            let reader = client.get_audiocaptureclient()?;
            let mut bytes = Vec::new();
            client.start_stream()?;
            while !stop.load(Ordering::Acquire) {
                let _ = event.wait_for_event(100);
                while let Some(frames) = reader.get_next_packet_size()?.filter(|&n| n > 0) {
                    bytes.resize(frames as usize * FRAME_BYTES, 0);
                    let (actual, flags) = reader.read_from_device(&mut bytes)?;
                    if actual == 0 { break; }
                    let chunk = &mut bytes[..actual as usize * FRAME_BYTES];
                    if flags.flags.silent { chunk.fill(0); }
                    let mut queue = sound.lock().unwrap_or_else(|e| e.into_inner());
                    // At most ten seconds wait for the picture: a game whose picture stopped (a loading screen
                    // Windows doesn't repaint) must not fill memory.
                    if queue.len() < RATE as usize * FRAME_BYTES * 10 { queue.extend_from_slice(chunk); }
                }
            }
            client.stop_stream()
        })();
        if initialized { wasapi::deinitialize(); }
        result
    }
}

#[cfg(not(windows))]
mod win {
    use std::path::Path;
    pub(super) fn shot(_: isize, _: &Path) -> Result<(), String> { Err("Capture needs Windows".into()) }
    pub(super) fn screen_of(_: isize) -> isize { 0 }
    pub(super) fn window_shot(_: isize, _: &Path) -> Result<&'static str, String> { Err("Capture needs Windows".into()) }
    pub(super) struct Session;
    pub(in super::super) struct Finished { pub frames: u64, pub how: &'static str, pub problem: Option<String> }
    impl Session {
        pub(super) fn start(_: isize, _: u32, _: &Path) -> Result<Self, String> { Err("Capture needs Windows".into()) }
        pub(super) fn ended(&self) -> bool { false }
        pub(super) fn finish(self) -> Result<Finished, String> { Ok(Finished { frames: 0, how: "none", problem: None }) }
    }
}

// ---- Core 3.0.0: the rolling recording behind Home + left stick up (eternal/ingame/clip.rs) -----------------------------

/// The last 30 seconds as a clip reuses this file's recorder for its pieces, and keeps the finished clip like any other
/// capture (the index Media reads, the asset scope). The pieces themselves live in Core's own buffer folder.
pub(crate) mod rolling {
    use super::*;

    pub(crate) struct Piece(win::Session);

    impl Piece {
        pub(crate) fn start(monitor: isize, pid: u32, path: &Path) -> Result<Self, String> { win::Session::start(monitor, pid, path).map(Piece) }
        /// Pictures recorded, how, and the first problem on the way.
        pub(crate) fn finish(self) -> Result<(u64, &'static str, Option<String>), String> {
            self.0.finish().map(|finished| (finished.frames, finished.how, finished.problem))
        }
    }

    /// Where the clip of `game` goes: beside Core's other captures, named as they are.
    pub(crate) fn clip_path(game: &str) -> Result<PathBuf, String> { next_path(game, "mp4") }

    /// A finished clip joins Core's captures (Media's list) and the page may show it.
    pub(crate) fn keep(app: &AppHandle, path: &Path, game: &str) { remember(path, game); allow(app, path); }
}

// ---- The overlay above games: the toast and the REC pill ---------------------------------------------------------

pub(crate) mod overlay {
    use super::*;

    static SHOWN: AtomicU64 = AtomicU64::new(0);
    static LAST: LazyLock<Mutex<Option<CaptureEvent>>> = LazyLock::new(Default::default);

    /// What the overlay page asks for when it has just loaded (an event may have gone before it listened).
    pub(crate) fn state() -> Option<CaptureEvent> {
        let last = LAST.lock().unwrap_or_else(|e| e.into_inner()).clone();
        match recording_since() {
            Some(started_at) => Some(CaptureEvent { kind: "recording", started_at: Some(started_at), over_game: true, ..last.unwrap_or_default() }),
            None => last,
        }
    }

    pub(crate) fn show(app: &AppHandle, event: &CaptureEvent) {
        *LAST.lock().unwrap_or_else(|e| e.into_inner()) = Some(event.clone());
        let shown = SHOWN.fetch_add(1, Ordering::Relaxed) + 1;
        place(app, true);
        let _ = app.emit_to(OVERLAY, EVENT, event);
        if event.kind == "recording" { return; }
        // The toast leaves after a few seconds; the window goes with it unless a clip is still recording.
        let app = app.clone();
        std::thread::spawn(move || {
            std::thread::sleep(TOAST);
            if SHOWN.load(Ordering::Relaxed) != shown { return; }
            *LAST.lock().unwrap_or_else(|e| e.into_inner()) = None;
            if !recording() { place(&app, false); }
        });
    }

    /// 2.5.0: a screenshot's instant cue. The overlay comes up (over a game or over Core) just long enough for the flash;
    /// the saved card follows in whichever window shows it. Never replayed to a page that loads later.
    /// The shutter sound plays in the window in front: the overlay over a game, Core's own page otherwise.
    pub(crate) fn shutter(app: &AppHandle, over_game: bool) {
        let shown = SHOWN.fetch_add(1, Ordering::Relaxed) + 1;
        place(app, true);
        let event = CaptureEvent { kind: "shutter", started_at: Some(unix_ms()), over_game, ..Default::default() };
        let _ = app.emit_to(OVERLAY, EVENT, &event);
        let _ = app.emit_to("main", EVENT, &event);
        let app = app.clone();
        std::thread::spawn(move || {
            std::thread::sleep(SHUTTER);
            if SHOWN.load(Ordering::Relaxed) != shown { return; }
            if !recording() { place(&app, false); }
        });
    }

    /// While a clip records: the overlay shows over a game and steps aside when Core is in front (Core's own
    /// page shows the REC pill then).
    pub(crate) fn follow(app: &AppHandle) {
        place(app, !super::super::procs::core_in_front());
    }

    #[cfg(windows)]
    fn place(app: &AppHandle, visible: bool) {
        use tauri::{WebviewUrl, WebviewWindowBuilder};
        use windows_sys::Win32::Graphics::Gdi::{GetMonitorInfoW, MONITORINFO};
        use windows_sys::Win32::UI::WindowsAndMessaging::{GetForegroundWindow, GetWindowLongPtrW, SetWindowDisplayAffinity, SetWindowLongPtrW,
            SetWindowPos, ShowWindow, GWL_EXSTYLE, HWND_TOPMOST, SWP_NOACTIVATE, SWP_SHOWWINDOW, SW_HIDE, WDA_EXCLUDEFROMCAPTURE,
            WS_EX_NOACTIVATE, WS_EX_TOOLWINDOW, WS_EX_TRANSPARENT};
        let handle = app.clone();
        let _ = app.run_on_main_thread(move || {
            if !visible {
                if let Some(hwnd) = handle.get_webview_window(OVERLAY).and_then(|window| window.hwnd().ok()) { unsafe { ShowWindow(hwnd.0, SW_HIDE) }; }
                return;
            }
            let bounds = unsafe {
                let mut info = MONITORINFO { cbSize: std::mem::size_of::<MONITORINFO>() as u32, ..MONITORINFO::default() };
                if GetMonitorInfoW(crate::eternal::screen_choice::monitor_for(GetForegroundWindow()), &mut info) == 0 { return; }
                info.rcMonitor
            };
            let window = handle.get_webview_window(OVERLAY).or_else(|| {
                let mut builder = WebviewWindowBuilder::new(&handle, OVERLAY, WebviewUrl::App("index.html?overlay=core-capture".into()))
                    .title("Core").visible(false).focused(false).focusable(false).decorations(false)
                    .transparent(true).resizable(false).skip_taskbar(true).shadow(false)
                    .data_directory(crate::paths::get().main_webview().to_path_buf());
                if let Some(args) = handle.config().app.windows.iter().find(|window| window.label == "main")
                    .and_then(|window| window.additional_browser_args.as_deref()) {
                    builder = builder.additional_browser_args(args);
                }
                builder.build().map_err(|error| crate::log::warn(&format!("capture overlay: window unavailable ({error})"))).ok()
            });
            let Some(window) = window else { return };
            let _ = window.set_ignore_cursor_events(true);
            let placed = window.hwnd().is_ok_and(|hwnd| unsafe {
                let style = GetWindowLongPtrW(hwnd.0, GWL_EXSTYLE);
                SetWindowLongPtrW(hwnd.0, GWL_EXSTYLE, style | (WS_EX_NOACTIVATE | WS_EX_TOOLWINDOW | WS_EX_TRANSPARENT) as isize);
                // The REC pill and the toast never end up in a screenshot or a clip.
                SetWindowDisplayAffinity(hwnd.0, WDA_EXCLUDEFROMCAPTURE);
                SetWindowPos(hwnd.0, HWND_TOPMOST, bounds.left, bounds.top, bounds.right - bounds.left, bounds.bottom - bounds.top,
                    SWP_NOACTIVATE | SWP_SHOWWINDOW) != 0
            });
            if !placed { crate::log::warn("capture overlay: could not be placed above the game"); }
        });
    }
    #[cfg(not(windows))]
    fn place(_: &AppHandle, _: bool) {}
}

// ---- Game Bar: it hears the Xbox pad's Share button too ---------------------------------------------------------

pub(crate) mod game_bar {
    const DVR: &str = r"Software\Microsoft\Windows\CurrentVersion\GameDVR";
    const STORE: &str = r"System\GameConfigStore";

    /// Game Bar's captures are on (Windows' default when the values are missing).
    #[cfg(windows)]
    pub(crate) fn captures_on() -> bool {
        use winreg::{enums::HKEY_CURRENT_USER, RegKey};
        let user = RegKey::predef(HKEY_CURRENT_USER);
        let dvr = user.open_subkey(DVR).and_then(|key| key.get_value::<u32, _>("AppCaptureEnabled")).unwrap_or(1);
        let store = user.open_subkey(STORE).and_then(|key| key.get_value::<u32, _>("GameDVR_Enabled")).unwrap_or(1);
        dvr != 0 && store != 0
    }
    #[cfg(not(windows))]
    pub(crate) fn captures_on() -> bool { false }

    /// Turns Game Bar's captures (its screenshots and recordings, the Share button's included) off or back on,
    /// the same two switches as Settings › Gaming › Captures. Nothing else of Game Bar changes.
    #[cfg(windows)]
    pub(crate) fn set_captures(on: bool) -> Result<(), String> {
        use winreg::{enums::HKEY_CURRENT_USER, RegKey};
        let user = RegKey::predef(HKEY_CURRENT_USER);
        let value = u32::from(on);
        let (dvr, _) = user.create_subkey(DVR).map_err(|_| "Couldn't change Game Bar's setting".to_owned())?;
        dvr.set_value("AppCaptureEnabled", &value).map_err(|_| "Couldn't change Game Bar's setting".to_owned())?;
        let (store, _) = user.create_subkey(STORE).map_err(|_| "Couldn't change Game Bar's setting".to_owned())?;
        store.set_value("GameDVR_Enabled", &value).map_err(|_| "Couldn't change Game Bar's setting".to_owned())?;
        crate::log::info(&format!("capture: Game Bar captures turned {}", if on { "on" } else { "off" }));
        Ok(())
    }
    #[cfg(not(windows))]
    pub(crate) fn set_captures(_: bool) -> Result<(), String> { Err("Game Bar needs Windows".into()) }

    // 2.1.0: Game Bar's captures rest while Core records, so only one recorder runs. A small marker in Core's data
    // folder remembers that Core turned them off, so a crash mid-clip can't leave them off for good.
    static PAUSED: std::sync::atomic::AtomicBool = std::sync::atomic::AtomicBool::new(false);
    fn marker() -> std::path::PathBuf { crate::paths::get().data().join("core-gamebar-paused") }

    /// Turns Game Bar's captures off for a clip, if they're on; true when Core turned them off.
    pub(crate) fn pause_for_clip() -> bool {
        if !captures_on() { return false; }
        let _ = std::fs::write(marker(), b"1");
        match set_captures(false) {
            Ok(()) => { PAUSED.store(true, std::sync::atomic::Ordering::Release); true }
            Err(error) => { let _ = std::fs::remove_file(marker()); crate::log::info(&format!("capture: Game Bar kept its captures on ({error})")); false }
        }
    }

    /// After the clip: Game Bar's captures back on, if Core turned them off.
    pub(crate) fn resume_after_clip() {
        if !PAUSED.swap(false, std::sync::atomic::Ordering::AcqRel) { return; }
        if set_captures(true).is_ok() { let _ = std::fs::remove_file(marker()); }
    }

    /// At start: a run that ended mid-clip left them off; they go back on.
    pub(crate) fn restore_after_crash() {
        if !marker().is_file() { return; }
        crate::log::info("capture: putting Game Bar's captures back on after an interrupted clip");
        if set_captures(true).is_ok() { let _ = std::fs::remove_file(marker()); }
    }
}

#[cfg(test)]
mod hold_tests {
    /// Core 2.3.0: the capture button's hold (record) is the controls map's one hold length, 0.6 s (map.ts HOLD_MS).
    #[test]
    fn capture_hold_is_the_maps_hold() {
        assert_eq!(super::HOLD.as_millis(), 600);
    }

    /// 3.2.0 (C5): a capture of Core itself keeps the page Core showed; a game's keeps the game.
    #[test]
    fn core_captures_take_the_page_core_showed() {
        assert_eq!(super::index_name("Core", Some("Core Search")), "Core Search");
        assert_eq!(super::index_name("Core", None), "Core");
        assert_eq!(super::index_name("Elden Ring", Some("Core Search")), "Elden Ring");
    }
}
