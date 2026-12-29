//! Core 3.0.0: the last 30 seconds as a clip (Home + left stick up in a PC game; board ScLeft). New to Core, so it has its
//! own switch (Settings › Controllers › Capture, off by default): while it's on and a PC game Core launched is in front, Core keeps a
//! rolling recording of the screen and the game's own sound in short pieces in its own folder, made by the same recorder
//! as Core's clips (capture.rs, Windows Graphics Capture or DXGI Desktop Duplication, Windows' own H.264 encoder). A
//! press joins the last pieces into one clip of the last 30 seconds with Core's own ffmpeg (no re-encode) and saves it
//! beside Core's other captures, where Media lists it.
//!
//! Each piece is 20 seconds; the next one starts before the last one is closed, so nothing is missed at the joins, and
//! only the last three are kept. The recording rests while a clip of Core's own records (Home + A held) and stops when
//! the game closes or the switch goes off. Its cost is logged at every piece as `[core:clip]`: pictures recorded, the
//! time to close a piece, and the game's frame rate with the recording on against just before it started (when
//! PresentMon is already reading frames for the FPS counter; Core doesn't start it just to measure).

use serde::Serialize;
use std::path::{Path, PathBuf};
use std::sync::atomic::{AtomicBool, AtomicU64, Ordering};
use std::sync::{LazyLock, Mutex};
use std::time::{Duration, Instant};
use tauri::AppHandle;

const PIECE: Duration = Duration::from_secs(20);
const KEEP: usize = 3;
const CLIP: f64 = 30.0;

static ENABLED: AtomicBool = AtomicBool::new(false);
static SERIAL: AtomicU64 = AtomicU64::new(0);
/// 3.4.0 (N1438): one save at a time (a second press answers "already saving"); pieces a save is joining are never removed
/// meanwhile.
static SAVING: AtomicBool = AtomicBool::new(false);
struct Saving;
impl Drop for Saving { fn drop(&mut self) { SAVING.store(false, Ordering::Release); } }

#[derive(Serialize, Clone, Default, Debug)]
#[serde(rename_all = "camelCase")]
pub struct ClipState {
    /// The switch in Settings.
    pub on: bool,
    /// A recording is keeping the last seconds now.
    pub recording: bool,
    /// How many seconds a press would save now (up to 30).
    pub ready_seconds: u64,
}

/// One closed piece: its file and how long it ran.
#[derive(Clone, Debug)]
pub(crate) struct Piece { pub path: PathBuf, pub seconds: f64 }

struct Buffer {
    game: String,
    pid: u32,
    current: Option<(crate::eternal::capture::rolling::Piece, PathBuf, Instant)>,
    closed: Vec<Piece>,
    next: u64,
}
static BUFFER: LazyLock<Mutex<Option<Buffer>>> = LazyLock::new(Default::default);

pub(crate) fn state() -> ClipState {
    let buffer = BUFFER.lock().unwrap_or_else(|e| e.into_inner());
    let ready = buffer.as_ref().map_or(0.0, |buffer| {
        buffer.closed.iter().map(|piece| piece.seconds).sum::<f64>() + buffer.current.as_ref().map_or(0.0, |(_, _, at)| at.elapsed().as_secs_f64())
    });
    ClipState { on: ENABLED.load(Ordering::Acquire), recording: buffer.as_ref().is_some_and(|b| b.current.is_some()), ready_seconds: ready.min(CLIP) as u64 }
}

fn folder() -> PathBuf { crate::paths::get().data().join("core-clip-buffer") }

/// The switch (the page sends it at start and on every change).
pub(crate) fn set_enabled(app: &AppHandle, on: bool) {
    let was = ENABLED.swap(on, Ordering::AcqRel);
    if was == on { return; }
    crate::log::info(&format!("[core:clip] the last 30 seconds: switch {}", if on { "on" } else { "off" }));
    if on {
        // A watcher from an earlier switch-on sees the new serial and leaves without touching the buffer.
        let app = app.clone();
        let serial = SERIAL.fetch_add(1, Ordering::AcqRel) + 1;
        let _ = std::thread::Builder::new().name("core-clip-buffer".into()).spawn(move || watch(&app, serial));
    } else {
        SERIAL.fetch_add(1, Ordering::AcqRel);
        stop("switched off");
    }
}

/// Every second: start the recording when a PC game is in front, rotate pieces, and stop when the game is gone.
fn watch(app: &AppHandle, serial: u64) {
    let _ = std::fs::create_dir_all(folder());
    clear_folder();
    loop {
        std::thread::sleep(Duration::from_secs(1));
        if SERIAL.load(Ordering::Acquire) != serial { break; }
        if !ENABLED.load(Ordering::Acquire) { stop("switched off"); break; }
        // A clip of Core's own is recording: one recorder at a time.
        if crate::eternal::capture::recording() { pause("Core is recording a clip"); continue; }
        let running = BUFFER.lock().unwrap_or_else(|e| e.into_inner()).as_ref().map(|b| (b.pid, b.current.as_ref().map(|(_, _, at)| at.elapsed())));
        match running {
            Some((pid, current)) => {
                if crate::launch_curtain::live_process_creation(pid).is_none() { stop("the game closed"); continue; }
                // Core's own screens over the game are never kept: the recording rests until the game is back in front.
                if crate::eternal::procs::core_in_front() { if current.is_some() { pause("Core is in front"); } continue; }
                // 3.4.0 (N0130, N1435): only the buffer's own game is recorded. Another game Core launched in front starts a
                // new buffer for it; anything else (a browser, the desktop, a game parked by Quick Resume behind) rests it.
                if crate::eternal::procs::foreground_pid() != Some(pid) {
                    let other = super::front(app).filter(|front| front.emulator.is_none() && front.game_id.is_some() && front.pid != pid);
                    if other.is_some() { stop("another game is in front"); }
                    else if current.is_some() { pause("another program is in front"); }
                    continue;
                }
                match current {
                    None => resume_piece(),
                    Some(elapsed) if elapsed >= PIECE => rotate(),
                    _ => {}
                }
            }
            None => {
                let Some(front) = super::front(app) else { continue };
                // Only a PC game Core knows it's playing (its own launch): never an emulator, a browser or another app.
                if front.emulator.is_some() || front.game_id.is_none() { continue; }
                begin(&front, serial);
            }
        }
    }
}

#[cfg(windows)]
fn monitor_of(window: isize) -> isize {
    use windows_sys::Win32::Graphics::Gdi::{MonitorFromWindow, MONITOR_DEFAULTTONEAREST};
    unsafe { MonitorFromWindow(window as windows_sys::Win32::Foundation::HWND, MONITOR_DEFAULTTONEAREST) as isize }
}
#[cfg(not(windows))]
fn monitor_of(_window: isize) -> isize { 0 }

/// The game's frame rate just before the recording started (when PresentMon is already reading), to log the cost against.
static BASELINE: LazyLock<Mutex<Option<f64>>> = LazyLock::new(Default::default);
/// The monitor of the game's window, kept for the pieces after the first.
static MONITOR: AtomicU64 = AtomicU64::new(0);

fn game_fps() -> Option<f64> {
    let status = crate::eternal::presentmon::status();
    if !status.running { return None; }
    crate::eternal::presentmon::reading().map(|reading| reading.fps)
}

fn begin(front: &super::Front, serial: u64) {
    *BASELINE.lock().unwrap_or_else(|e| e.into_inner()) = game_fps();
    MONITOR.store(monitor_of(front.window) as u64, Ordering::Release);
    {
        // 3.4.0 (N0132): checked under the buffer's lock: a switch-off since this pass began leaves nothing recording.
        let mut slot = BUFFER.lock().unwrap_or_else(|e| e.into_inner());
        if SERIAL.load(Ordering::Acquire) != serial || !ENABLED.load(Ordering::Acquire) { return; }
        *slot = Some(Buffer { game: front.title.clone(), pid: front.pid, current: None, closed: Vec::new(), next: 1 });
    }
    crate::log::info(&format!("[core:clip] keeping the last 30 seconds of {}; game at {} before", front.title, fps_words(game_fps())));
    resume_piece();
}

fn fps_words(fps: Option<f64>) -> String { fps.map_or("unmeasured (the FPS counter's reader isn't on)".into(), |fps| format!("{fps:.0} fps")) }

fn start_piece(buffer: &mut Buffer) -> Result<(), String> {
    let path = folder().join(format!("piece-{}.mp4", buffer.next));
    buffer.next += 1;
    let _ = std::fs::remove_file(&path); // a leftover piece of Core's own buffer
    let piece = crate::eternal::capture::rolling::Piece::start(MONITOR.load(Ordering::Acquire) as isize, buffer.pid, &path)?;
    buffer.current = Some((piece, path, Instant::now()));
    Ok(())
}

fn resume_piece() {
    let mut slot = BUFFER.lock().unwrap_or_else(|e| e.into_inner());
    if !ENABLED.load(Ordering::Acquire) { return; } // 3.4.0 (N0132)
    let Some(buffer) = slot.as_mut() else { return };
    if buffer.current.is_some() { return; }
    if let Err(message) = start_piece(buffer) {
        crate::log::warn(&format!("[core:clip] the recording didn't start ({message}); trying again in a moment"));
    }
}

/// Starts the next piece, then closes the last one (so the two overlap a little rather than leave a gap).
fn rotate() {
    let mut slot = BUFFER.lock().unwrap_or_else(|e| e.into_inner());
    let Some(buffer) = slot.as_mut() else { return };
    let old = buffer.current.take();
    if let Err(message) = start_piece(buffer) { crate::log::warn(&format!("[core:clip] the next piece didn't start ({message})")); }
    let game = buffer.game.clone();
    drop(slot);
    if let Some(old) = old { close(old, &game); }
}

/// 3.4.0 (N0131, N1437): which closed pieces to drop: the oldest go only while the rest still hold the last 30 seconds (3.3.0
/// kept three of any length, so a few short pieces from pauses and saves pushed out the full ones).
pub(crate) fn drop_count(pieces: &[f64]) -> usize {
    let mut gone = 0;
    while pieces.len() - gone > 1 && pieces[gone + 1..].iter().sum::<f64>() >= CLIP { gone += 1; }
    gone
}

fn close((piece, path, started): (crate::eternal::capture::rolling::Piece, PathBuf, Instant), game: &str) {
    let seconds = started.elapsed().as_secs_f64();
    // 3.4.0 (N1439): Windows' clock runs on while the PC sleeps, so a piece that "ran" far past its 20 s slept: its length
    // can't be trusted to cut the clip, so it and the ones before it go, and the buffer starts fresh.
    if seconds > PIECE.as_secs_f64() * 3.0 {
        let _ = piece.finish();
        let _ = std::fs::remove_file(&path);
        let mut slot = BUFFER.lock().unwrap_or_else(|e| e.into_inner());
        if let Some(buffer) = slot.as_mut() {
            if !SAVING.load(Ordering::Acquire) { for gone in buffer.closed.drain(..) { let _ = std::fs::remove_file(gone.path); } }
        }
        crate::log::info(&format!("[core:clip] a piece ran {seconds:.0} s (the PC slept); the buffer starts fresh"));
        return;
    }
    let closing = Instant::now();
    let finished = piece.finish();
    let close_ms = closing.elapsed().as_millis();
    match finished {
        Ok((frames, how, problem)) if frames > 0 && path.is_file() => {
            let baseline = *BASELINE.lock().unwrap_or_else(|e| e.into_inner());
            crate::log::info(&format!("[core:clip] piece of {game}: {frames} pictures in {seconds:.1} s ({:.0} a second, {how}), closed in {close_ms} ms; game at {} now, {} before{}",
                frames as f64 / seconds.max(0.1), fps_words(game_fps()), fps_words(baseline),
                problem.map(|p| format!("; {p}")).unwrap_or_default()));
            let mut slot = BUFFER.lock().unwrap_or_else(|e| e.into_inner());
            if let Some(buffer) = slot.as_mut() {
                buffer.closed.push(Piece { path, seconds });
                // 3.4.0 (N1438): never while a save is joining them; the next close tidies up.
                if !SAVING.load(Ordering::Acquire) {
                    let lengths: Vec<f64> = buffer.closed.iter().map(|piece| piece.seconds).collect();
                    let gone = drop_count(&lengths).max(buffer.closed.len().saturating_sub(KEEP * 3));
                    for gone in buffer.closed.drain(..gone) { let _ = std::fs::remove_file(gone.path); } // Core's own buffer pieces, never a capture
                }
            } else {
                let _ = std::fs::remove_file(path);
            }
        }
        Ok((frames, how, problem)) => {
            crate::log::warn(&format!("[core:clip] a piece came out empty ({frames} pictures, {how}; {})", problem.as_deref().unwrap_or("no error")));
            let _ = std::fs::remove_file(path);
        }
        Err(message) => {
            crate::log::warn(&format!("[core:clip] a piece didn't close ({message})"));
            let _ = std::fs::remove_file(path);
        }
    }
}

fn pause(why: &str) {
    let mut slot = BUFFER.lock().unwrap_or_else(|e| e.into_inner());
    let Some(buffer) = slot.as_mut() else { return };
    let Some(current) = buffer.current.take() else { return };
    let game = buffer.game.clone();
    drop(slot);
    crate::log::info(&format!("[core:clip] resting: {why}"));
    close(current, &game);
}

fn stop(why: &str) {
    let taken = BUFFER.lock().unwrap_or_else(|e| e.into_inner()).take();
    let Some(mut buffer) = taken else { return };
    if let Some(current) = buffer.current.take() { let _ = current.0.finish(); let _ = std::fs::remove_file(&current.1); }
    // 3.4.0 (N1438): pieces a save is joining go once it's done.
    let pieces = buffer.closed;
    let _ = std::thread::Builder::new().name("core-clip-tidy".into()).spawn(move || {
        for _ in 0..600 { if !SAVING.load(Ordering::Acquire) { break; } std::thread::sleep(Duration::from_millis(100)); }
        for piece in pieces { let _ = std::fs::remove_file(piece.path); }
    });
    crate::log::info(&format!("[core:clip] stopped keeping the last 30 seconds: {why}"));
}

/// Pieces left by a run that ended suddenly (only Core's own piece files).
fn clear_folder() {
    for entry in std::fs::read_dir(folder()).into_iter().flatten().flatten() {
        let name = entry.file_name().to_string_lossy().to_string();
        if (name.starts_with("piece-") && name.ends_with(".mp4")) || name == "pieces.txt" { let _ = std::fs::remove_file(entry.path()); }
    }
}

pub(crate) enum Refused { Off, Failed(String) }

/// Which closed pieces make up the last `want` seconds, and where to start in the first: (pieces from, offset seconds).
pub(crate) fn last_seconds(pieces: &[f64], want: f64) -> (usize, f64) {
    let mut total = 0.0;
    let mut from = pieces.len();
    while from > 0 && total < want { from -= 1; total += pieces[from]; }
    (from, (total - want).max(0.0))
}

/// A line of ffmpeg's concat list for one file (single quotes doubled as the format asks).
pub(crate) fn concat_line(path: &Path) -> String {
    format!("file '{}'\n", path.to_string_lossy().replace('\\', "/").replace('\'', "'\\''"))
}

/// Saves the last 30 seconds as a clip. Blocking: closes the piece being recorded (the next starts first), joins the last
/// pieces with ffmpeg without re-encoding, and keeps the clip beside Core's captures. Answers the clip's path.
pub(crate) fn save(app: &AppHandle, front_pid: u32) -> Result<String, Refused> {
    if !ENABLED.load(Ordering::Acquire) { return Err(Refused::Off); }
    if SAVING.swap(true, Ordering::AcqRel) { return Err(Refused::Failed("already saving the last clip".into())); }
    let _saving = Saving;
    // 3.4.0 (N1435): only the game the buffer holds; another game in front has nothing kept yet.
    let buffer_pid = BUFFER.lock().unwrap_or_else(|e| e.into_inner()).as_ref().map(|b| b.pid);
    if buffer_pid.is_some_and(|pid| pid != front_pid) { return Err(Refused::Failed("this game's recording has only just started".into())); }
    let have = BUFFER.lock().unwrap_or_else(|e| e.into_inner()).as_ref().map(|b| b.current.is_some() || !b.closed.is_empty());
    match have {
        None => return Err(Refused::Failed("the recording hasn't started yet".into())),
        Some(false) => return Err(Refused::Failed("nothing recorded yet".into())),
        Some(true) => {}
    }
    let pressed = Instant::now();
    // The piece being recorded closes (the next one starts first); while resting, the closed pieces are all there is.
    let recording = BUFFER.lock().unwrap_or_else(|e| e.into_inner()).as_ref().is_some_and(|b| b.current.is_some());
    if recording { rotate(); }
    let (pieces, game) = {
        let slot = BUFFER.lock().unwrap_or_else(|e| e.into_inner());
        let buffer = slot.as_ref().ok_or_else(|| Refused::Failed("the recording stopped".into()))?;
        (buffer.closed.clone(), buffer.game.clone())
    };
    if pieces.is_empty() { return Err(Refused::Failed("nothing recorded yet".into())); }
    let lengths: Vec<f64> = pieces.iter().map(|piece| piece.seconds).collect();
    let (from, offset) = last_seconds(&lengths, CLIP);
    let used = &pieces[from..];
    let list = folder().join("pieces.txt");
    let text: String = used.iter().map(|piece| concat_line(&piece.path)).collect();
    std::fs::write(&list, text).map_err(|_| Refused::Failed("couldn't write the list of pieces".into()))?;
    let out = crate::eternal::capture::rolling::clip_path(&game).map_err(Refused::Failed)?;
    let ffmpeg = crate::cinema_transcode::ffmpeg(app).ok_or_else(|| Refused::Failed("Core's ffmpeg is missing".into()))?;
    let mut command = std::process::Command::new(ffmpeg);
    command.args(["-hide_banner", "-loglevel", "error", "-y", "-f", "concat", "-safe", "0"]);
    if offset > 0.05 { command.args(["-ss", &format!("{offset:.2}")]); }
    command.arg("-i").arg(&list).args(["-c", "copy", "-movflags", "+faststart"]).arg(&out);
    #[cfg(windows)]
    { use std::os::windows::process::CommandExt; command.creation_flags(0x0800_0000); } // CREATE_NO_WINDOW
    let result = command.output();
    let _ = std::fs::remove_file(&list);
    let seconds = (lengths[from..].iter().sum::<f64>() - offset).round() as u64;
    match result {
        Ok(output) if output.status.success() && out.is_file() => {
            crate::eternal::capture::rolling::keep(app, &out, &game);
            crate::log::info(&format!("[core:clip] saved the last {seconds} s of {game} from {} pieces in {} ms", used.len(), pressed.elapsed().as_millis()));
            Ok(out.to_string_lossy().into_owned())
        }
        Ok(output) => {
            let error = String::from_utf8_lossy(&output.stderr).lines().last().unwrap_or("no error text").chars().take(200).collect::<String>();
            crate::log::warn(&format!("[core:clip] joining the pieces failed ({error})"));
            Err(Refused::Failed("the clip couldn't be put together".into()))
        }
        Err(error) => {
            crate::log::warn(&format!("[core:clip] ffmpeg didn't start ({error})"));
            Err(Refused::Failed("the clip couldn't be put together".into()))
        }
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn short_pieces_never_push_out_the_last_thirty_seconds() {
        assert_eq!(drop_count(&[20.0, 20.0, 20.0]), 1);
        assert_eq!(drop_count(&[20.0, 5.0, 3.0, 4.0]), 0);
        assert_eq!(drop_count(&[20.0, 20.0, 5.0, 3.0, 4.0]), 1);
        assert_eq!(drop_count(&[20.0]), 0);
    }

    #[test]
    fn picks_the_last_thirty_seconds() {
        // Two full pieces and a short last one: 20 + 20 + 4 = 44 s, start 14 s into the first.
        let (from, offset) = last_seconds(&[20.0, 20.0, 4.0], 30.0);
        assert_eq!(from, 0);
        assert!((offset - 14.0).abs() < 1e-9);
        // Only 12 s recorded: all of it, from the start.
        assert_eq!(last_seconds(&[12.0], 30.0), (0, 0.0));
        // Plenty: only the pieces needed.
        let (from, offset) = last_seconds(&[20.0, 20.0, 20.0, 15.0], 30.0);
        assert_eq!(from, 2);
        assert!((offset - 5.0).abs() < 1e-9);
    }

    #[test]
    fn concat_lines_quote_paths() {
        assert_eq!(concat_line(Path::new(r"C:\Users\Vo n\it's\piece-1.mp4")), "file 'C:/Users/Vo n/it'\\''s/piece-1.mp4'\n");
    }
}
