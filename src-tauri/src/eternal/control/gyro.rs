//! Core Control's gyro (Core 3.0.0, boards M3Gyro, M3GyroFeel, M3Pads): aim by tilting the controller. The sticks do the big
//! turns and your hands the fine ones. Gyro is off until chosen, game by game or for every game, and never moves Core's own
//! menus (the engine only runs it for a game in front).
//!
//! What it does, all pure and tested here:
//! - `GyroTune`, the profile's settings: works as off, the mouse, a stick, or the mouse with flick stick on the right stick;
//!   when it's on (always, while L2 is half pulled, while a pad is touched, while gripping); sensitivity, up and down, smoothing,
//!   invert, the game's one full turn in mouse counts (flick stick and the mouse scale share it).
//! - `GyroState::step`, angular speed (SDL's radians a second, already calibrated) to mouse counts or a stick position.
//! - `Flick`, flick stick: push the stick toward what you want to face and you face it at once, then roll it to keep turning.
//! - `Calibrator`, the three seconds of keeping still that measure the controller's resting drift (saved per controller, for
//!   every game, in %LOCALAPPDATA%\Core\Control\gyro-calibration.json).
//!
//! SDL's gyro axes on a gamepad: X runs left to right, Y up out of the face, Z toward you; positive is counter-clockwise looking
//! down the axis. So pitch (X) positive is the far edge lifting (aim up), yaw (Y) positive is turning left.
//! The approach follows SteamlessController (github.com/ddeverill/SteamlessController, MIT, his yes on 21 Dec) in carrying
//! fractions between loops, and JoyShockMapper's published ideas for tiered smoothing and flick stick.

use serde::{Deserialize, Serialize};
use std::collections::BTreeMap;
use std::path::PathBuf;
use std::sync::{LazyLock, Mutex};
use std::time::{Duration, Instant};

pub const DEG: f32 = 180.0 / std::f32::consts::PI;

#[derive(Serialize, Deserialize, Clone, Debug, PartialEq)]
#[serde(rename_all = "camelCase", default)]
pub struct GyroTune {
    /// off, mouse, stick, or flick (the mouse, and the right stick as flick stick).
    pub mode: String,
    /// always, lt_half (while L2 is half pulled), touch (while a pad set to switch it on is touched), grip (Steam Controller).
    pub when: String,
    /// How far the game turns for each degree you turn: 0.5 to 10.
    pub sensitivity: f32,
    /// Up and down, in percent of left and right: 10 to 200.
    pub vertical: f32,
    /// off, light, medium or strong.
    pub smoothing: String,
    pub invert_y: bool,
    /// The game's one full turn, in mouse counts (flick stick's "Match your game", M3GyroFeel): 100 to 40000.
    pub turn: f32,
    /// As a stick: which stick it moves (rs or ls).
    pub stick_to: String,
}

impl Default for GyroTune {
    fn default() -> Self {
        Self { mode: "off".into(), when: "lt_half".into(), sensitivity: 3.0, vertical: 80.0, smoothing: "light".into(), invert_y: false,
            turn: 1840.0, stick_to: "rs".into() }
    }
}

impl GyroTune {
    pub fn on(&self) -> bool { self.mode != "off" }
    pub fn flick(&self) -> bool { self.mode == "flick" }

    /// Clamps every number and drops unknown words, so a hand-edited file can't do harm.
    pub fn sanitize(&mut self) {
        if !matches!(self.mode.as_str(), "off" | "mouse" | "stick" | "flick") { self.mode = "off".into(); }
        if !matches!(self.when.as_str(), "always" | "lt_half" | "touch" | "grip") { self.when = "lt_half".into(); }
        self.sensitivity = finite(self.sensitivity, 3.0).clamp(0.5, 10.0);
        self.vertical = finite(self.vertical, 80.0).clamp(10.0, 200.0);
        if !matches!(self.smoothing.as_str(), "off" | "light" | "medium" | "strong") { self.smoothing = "light".into(); }
        self.turn = finite(self.turn, 1840.0).clamp(100.0, 40_000.0);
        if !matches!(self.stick_to.as_str(), "rs" | "ls") { self.stick_to = "rs".into(); }
    }
}

fn finite(value: f32, fallback: f32) -> f32 { if value.is_finite() { value } else { fallback } }

/// What the gyro asks for this loop.
#[derive(Clone, Copy, Debug, Default, PartialEq)]
pub struct GyroOut {
    /// Mouse counts (x right, y down).
    pub mouse: (f32, f32),
    /// A stick position (-1..1, y up), for "stick".
    pub stick: Option<(f32, f32)>,
}

/// Smoothing: below `low` degrees a second the movement is averaged over `window` seconds, above `high` it passes as it is, and
/// in between it blends. Small, shaky moves get steadier and big, quick turns stay sharp.
fn smoothing_of(level: &str) -> Option<(f32, f32, f32)> {
    match level {
        "light" => Some((1.5, 6.0, 0.05)),
        "medium" => Some((3.0, 10.0, 0.09)),
        "strong" => Some((5.0, 16.0, 0.15)),
        _ => None,
    }
}

/// Below this (degrees a second) a resting hand's tremor is pulled toward zero, so a held aim doesn't creep.
const TIGHTEN: f32 = 0.6;

#[derive(Clone, Debug, Default)]
pub struct GyroState {
    last: Option<Instant>,
    /// The smoothed pitch and yaw, degrees a second.
    smooth: (f32, f32),
    /// Whether the gyro was on last loop (a new start drops the smoothing's memory).
    was_on: bool,
}

impl GyroState {
    /// One loop: `rad` is SDL's gyro (radians a second, calibrated), `on` whether its switch-on condition holds now.
    pub fn step(&mut self, tune: &GyroTune, rad: Option<[f32; 3]>, on: bool, now: Instant) -> GyroOut {
        let dt = self.last.map(|last| now.saturating_duration_since(last).as_secs_f32()).unwrap_or(0.0).min(0.05);
        self.last = Some(now);
        let Some(rad) = rad.filter(|_| on && tune.on()) else { self.was_on = false; self.smooth = (0.0, 0.0); return GyroOut::default(); };
        if !self.was_on { self.smooth = (0.0, 0.0); }
        self.was_on = true;
        let (pitch, yaw) = (tighten(rad[0] * DEG), tighten(rad[1] * DEG));
        let (pitch, yaw) = match smoothing_of(&tune.smoothing) {
            Some((low, high, window)) if dt > 0.0 => {
                let alpha = (dt / window).clamp(0.0, 1.0);
                self.smooth.0 += (pitch - self.smooth.0) * alpha;
                self.smooth.1 += (yaw - self.smooth.1) * alpha;
                let speed = (pitch * pitch + yaw * yaw).sqrt();
                let raw = ((speed - low) / (high - low)).clamp(0.0, 1.0);
                (raw * pitch + (1.0 - raw) * self.smooth.0, raw * yaw + (1.0 - raw) * self.smooth.1)
            }
            _ => (pitch, yaw),
        };
        let vertical = tune.vertical / 100.0 * if tune.invert_y { -1.0 } else { 1.0 };
        if tune.mode == "stick" {
            // Full stick at 180 ÷ sensitivity degrees a second (60 at 3×), with a small push past a game's own deadzone.
            let full = 180.0 / tune.sensitivity;
            let x = -yaw / full;
            let y = pitch * vertical / full;
            return GyroOut { mouse: (0.0, 0.0), stick: Some(past_deadzone(x, y, 0.12)) };
        }
        let counts_per_degree = tune.sensitivity * tune.turn / 360.0;
        GyroOut { mouse: (-yaw * dt * counts_per_degree, -pitch * vertical * dt * counts_per_degree), stick: None }
    }
}

/// A resting hand's slow tremor fades out below `TIGHTEN` degrees a second, without a step where it starts.
fn tighten(speed: f32) -> f32 {
    let size = speed.abs();
    if size >= TIGHTEN { speed } else { speed * size / TIGHTEN }
}

/// A stick position pushed past a game's own deadzone: any movement starts at `anti` of the travel.
pub fn past_deadzone(x: f32, y: f32, anti: f32) -> (f32, f32) {
    let length = (x * x + y * y).sqrt();
    if length < 1e-4 { return (0.0, 0.0); }
    let out = (anti + (1.0 - anti) * length.min(1.0)).min(1.0);
    (x / length * out, y / length * out)
}

/// Whether the gyro's switch-on condition holds: L2's raw pull (0..1), whether a pad set to switch it on is touched, whether the
/// controller is gripped (None when it can't tell).
pub fn switched_on(tune: &GyroTune, lt: f32, touched: bool, grip: Option<bool>) -> bool {
    match tune.when.as_str() {
        "always" => true,
        "lt_half" => lt >= LT_HALF,
        "touch" => touched,
        "grip" => grip.unwrap_or(false),
        _ => false,
    }
}

/// "L2 half pulled": past this much of its travel.
pub const LT_HALF: f32 = 0.3;

// ——— Flick stick ———

/// Flick stick (M3GyroFeel): push the stick (or slide a thumb on a trackpad) toward what you want to face, and Core turns you
/// there at once; roll it round to keep turning. It turns with the mouse, in the game's own counts for one full turn.
#[derive(Clone, Debug, Default)]
pub struct Flick {
    /// Pushed past the flick point, and the angle it points at (degrees, 0 ahead, clockwise).
    held: Option<f32>,
    /// A flick still being played out: its total counts, how many are sent, and when it started.
    playing: Option<(f32, f32, Instant)>,
}

/// Past this much of the stick's travel a flick starts; below the release point it's over.
pub const FLICK_ON: f32 = 0.9;
pub const FLICK_OFF: f32 = 0.7;
/// A flick plays out over this long (eased), so the game's own smoothing doesn't drop it.
pub const FLICK_TIME: Duration = Duration::from_millis(100);

/// Degrees from straight ahead, clockwise, for a stick position (y up).
pub fn bearing(x: f32, y: f32) -> f32 { x.atan2(y) * DEG }

/// The shortest turn from `from` to `to`, -180..180 degrees.
pub fn wrap(degrees: f32) -> f32 {
    let mut d = degrees % 360.0;
    if d > 180.0 { d -= 360.0; }
    if d < -180.0 { d += 360.0; }
    d
}

impl Flick {
    /// One loop with the stick (or pad) position, y up; returns mouse counts to the right (negative to the left).
    pub fn step(&mut self, x: f32, y: f32, turn: f32, now: Instant) -> f32 {
        let length = (x * x + y * y).sqrt();
        let per_degree = turn / 360.0;
        let mut out = 0.0;
        match self.held {
            None if length >= FLICK_ON => {
                let angle = bearing(x, y);
                self.held = Some(angle);
                self.playing = Some((angle * per_degree, 0.0, now));
            }
            Some(previous) if length >= FLICK_OFF => {
                // Rolling: the change of direction turns you by as much.
                let angle = bearing(x, y);
                out += wrap(angle - previous) * per_degree;
                self.held = Some(angle);
            }
            Some(_) => self.held = None,
            None => {}
        }
        if let Some((total, sent, start)) = self.playing {
            let t = (now.saturating_duration_since(start).as_secs_f32() / FLICK_TIME.as_secs_f32()).clamp(0.0, 1.0);
            // Ease out: most of the turn at once, the rest settling.
            let eased = 1.0 - (1.0 - t) * (1.0 - t);
            let due = total * eased;
            out += due - sent;
            self.playing = if t >= 1.0 { None } else { Some((total, due, start)) };
        }
        out
    }

    pub fn reset(&mut self) { *self = Self::default(); }
}

// ——— "Match your game" (M3GyroFeel) ———

/// One full turn queued from the page: (counts, when the game came to the front, when the turn started, counts sent).
static TEST: Mutex<Option<(f32, Option<Instant>, Option<Instant>, f32)>> = Mutex::new(None);
/// The turn waits this long after the game is in front again, then plays over `TEST_TIME`.
pub const TEST_WAIT: Duration = Duration::from_millis(700);
pub const TEST_TIME: Duration = Duration::from_millis(1000);

/// "Turn me again": once the game is back in front, Core turns you once round with the counts given.
pub fn queue_test_turn(turn: f32) {
    let turn = finite(turn, 1840.0).clamp(100.0, 40_000.0);
    *TEST.lock().unwrap_or_else(|error| error.into_inner()) = Some((turn, None, None, 0.0));
    crate::log::info(&format!("[core:gyro] match your game: one turn of {turn:.0} counts once the game is in front"));
}

/// The controller loop's share of a queued turn this loop (mouse counts to the right); `front` is whether the game is in front.
pub fn test_turn(now: Instant, front: bool) -> f32 {
    let mut test = TEST.lock().unwrap_or_else(|error| error.into_inner());
    let Some((counts, since, started, sent)) = test.as_mut() else { return 0.0 };
    if !front { if started.is_none() { *since = None; } return 0.0; }
    let at = *since.get_or_insert(now);
    if now.saturating_duration_since(at) < TEST_WAIT { return 0.0; }
    let begun = *started.get_or_insert(now);
    let t = (now.saturating_duration_since(begun).as_secs_f32() / TEST_TIME.as_secs_f32()).clamp(0.0, 1.0);
    let due = *counts * t;
    let out = due - *sent;
    *sent = due;
    if t >= 1.0 { crate::log::info("[core:gyro] match your game: turned once round"); *test = None; }
    out
}

// ——— Calibration ———

/// How the three seconds of keeping still went (M3GyroFeel's four states).
#[derive(Serialize, Clone, Debug, PartialEq)]
#[serde(rename_all = "camelCase", tag = "phase")]
pub enum Calibration {
    /// Waiting for it to lie still.
    Waiting,
    /// Still: counting the three seconds (0..1).
    Holding { progress: f32 },
    /// Saved for this controller, for every game.
    Done,
    /// It moved, or never lay still: nothing changed.
    Moved,
    /// This controller has no gyro Core can read.
    NoGyro,
}

/// How long it must lie still, how long Core waits for it to, and how still is still (degrees a second from the mean).
pub const HOLD: Duration = Duration::from_secs(3);
pub const WAIT: Duration = Duration::from_secs(90);
const STILL: f32 = 0.8;
const BUMP: f32 = 2.5;
/// Half a second of samples decides that it's lying still.
const SETTLE: Duration = Duration::from_millis(500);

#[derive(Clone, Debug)]
pub struct Calibrator {
    started: Instant,
    settle: Vec<(Instant, [f32; 3])>,
    holding: Option<(Instant, [f64; 3], u32)>,
    pub result: Calibration,
    pub bias: Option<[f32; 3]>,
}

impl Calibrator {
    pub fn new(now: Instant) -> Self { Self { started: now, settle: Vec::new(), holding: None, result: Calibration::Waiting, bias: None } }

    /// One raw gyro sample (radians a second, no calibration applied).
    pub fn sample(&mut self, rad: [f32; 3], now: Instant) {
        if matches!(self.result, Calibration::Done | Calibration::Moved | Calibration::NoGyro) { return; }
        let deg = [rad[0] * DEG, rad[1] * DEG, rad[2] * DEG];
        if let Some((since, sum, n)) = self.holding.as_mut() {
            let mean = [sum[0] / f64::from(*n), sum[1] / f64::from(*n), sum[2] / f64::from(*n)];
            if (0..3).any(|axis| (f64::from(deg[axis]) - mean[axis]).abs() > f64::from(BUMP)) {
                self.result = Calibration::Moved;
                self.holding = None;
                return;
            }
            for axis in 0..3 { sum[axis] += f64::from(deg[axis]); }
            *n += 1;
            let held = now.saturating_duration_since(*since);
            if held >= HOLD {
                let n = f64::from(*n);
                self.bias = Some([(sum[0] / n) as f32 / DEG, (sum[1] / n) as f32 / DEG, (sum[2] / n) as f32 / DEG]);
                self.result = Calibration::Done;
            } else {
                self.result = Calibration::Holding { progress: held.as_secs_f32() / HOLD.as_secs_f32() };
            }
            return;
        }
        if now.saturating_duration_since(self.started) >= WAIT { self.result = Calibration::Moved; return; }
        self.settle.push((now, deg));
        self.settle.retain(|(at, _)| now.saturating_duration_since(*at) <= SETTLE);
        let span = self.settle.first().map_or(Duration::ZERO, |(at, _)| now.saturating_duration_since(*at));
        if span + Duration::from_millis(20) < SETTLE { return; }
        let n = self.settle.len() as f32;
        let mean: [f32; 3] = std::array::from_fn(|axis| self.settle.iter().map(|(_, s)| s[axis]).sum::<f32>() / n);
        let still = self.settle.iter().all(|(_, s)| (0..3).all(|axis| (s[axis] - mean[axis]).abs() <= STILL));
        if still {
            let sum = std::array::from_fn(|axis| self.settle.iter().map(|(_, s)| f64::from(s[axis])).sum::<f64>());
            self.holding = Some((now, sum, self.settle.len() as u32));
            self.result = Calibration::Holding { progress: 0.0 };
        }
    }
}

/// The controller's resting drift taken off a reading.
pub fn calibrated(rad: [f32; 3], bias: Option<[f32; 3]>) -> [f32; 3] {
    match bias { Some(b) => [rad[0] - b[0], rad[1] - b[1], rad[2] - b[2]], None => rad }
}

// ——— What the page sees, and the saved calibration ———

/// The page's live readout for one controller (M3Gyro "GYRO, LIVE").
#[derive(Serialize, Clone, Debug, Default, PartialEq)]
#[serde(rename_all = "camelCase")]
pub struct GyroLive {
    /// Degrees a second, after calibration.
    pub turning: f32,
    pub up_down: f32,
    pub still: bool,
    pub calibrated: bool,
}

#[derive(Default)]
struct Book {
    loaded: bool,
    bias: BTreeMap<String, [f32; 3]>,
    running: BTreeMap<String, Calibrator>,
    live: BTreeMap<String, (GyroLive, Instant)>,
}

static BOOK: LazyLock<Mutex<Book>> = LazyLock::new(|| Mutex::new(Book::default()));

#[derive(Serialize, Deserialize, Default)]
struct BookFile { pads: BTreeMap<String, [f32; 3]> }

fn book_path() -> Option<PathBuf> { super::store::root().map(|dir| dir.join("gyro-calibration.json")) }

fn load(book: &mut Book) {
    if book.loaded { return; }
    book.loaded = true;
    let Some(path) = book_path() else { return };
    let read = |path: &PathBuf| std::fs::read_to_string(path).ok().and_then(|text| serde_json::from_str::<BookFile>(&text).ok());
    if let Some(file) = read(&path).or_else(|| read(&path.with_extension("json.prev"))) {
        book.bias = file.pads.into_iter().filter(|(key, bias)| key.len() <= 80 && bias.iter().all(|v| v.is_finite() && v.abs() < 0.5)).collect();
    }
}

/// Writes the calibration file the settings-safe way: only after reading it, through a temporary file, keeping the old one.
fn save(book: &Book) -> Result<(), String> {
    let path = book_path().ok_or("No place for the gyro calibration")?;
    if let Some(dir) = path.parent() { std::fs::create_dir_all(dir).map_err(|error| error.to_string())?; }
    let text = serde_json::to_string_pretty(&BookFile { pads: book.bias.clone() }).map_err(|error| error.to_string())?;
    let temporary = path.with_extension("json.tmp");
    std::fs::write(&temporary, text).map_err(|error| error.to_string())?;
    if path.is_file() { let _ = std::fs::copy(&path, path.with_extension("json.prev")); }
    std::fs::rename(&temporary, &path).map_err(|error| error.to_string())
}

/// The saved resting drift of a controller (by Core Control's pad key).
pub fn bias_of(key: &str) -> Option<[f32; 3]> {
    let mut book = BOOK.lock().unwrap_or_else(|error| error.into_inner());
    load(&mut book);
    book.bias.get(key).copied()
}

/// Starts (or restarts) calibrating a controller.
pub fn start_calibration(key: &str, now: Instant) {
    let mut book = BOOK.lock().unwrap_or_else(|error| error.into_inner());
    load(&mut book);
    book.running.insert(key.to_owned(), Calibrator::new(now));
    crate::log::info(&format!("[core:gyro] calibrating {key}: waiting for it to lie still"));
}

/// Where a controller's calibration stands (None when none was asked for).
pub fn calibration(key: &str) -> Option<Calibration> {
    let book = BOOK.lock().unwrap_or_else(|error| error.into_inner());
    book.running.get(key).map(|run| run.result.clone())
}

/// The controller loop's look at every pad (mod.rs, while the engine reads live): feeds a running calibration with raw readings
/// and keeps the page's live readout.
pub fn observe(now: Instant, key: &str, rad: Option<[f32; 3]>) {
    let mut book = BOOK.lock().unwrap_or_else(|error| error.into_inner());
    load(&mut book);
    let Some(rad) = rad else {
        if let Some(run) = book.running.get_mut(key) {
            if now.saturating_duration_since(run.started) > Duration::from_secs(2) && run.result == Calibration::Waiting { run.result = Calibration::NoGyro; }
        }
        return;
    };
    let mut finished = None;
    if let Some(run) = book.running.get_mut(key) {
        let before = run.result.clone();
        run.sample(rad, now);
        if run.result != before {
            match &run.result {
                Calibration::Done => finished = run.bias,
                Calibration::Moved => crate::log::info(&format!("[core:gyro] calibrating {key}: it moved, nothing changed")),
                Calibration::Holding { progress } if *progress == 0.0 => crate::log::info(&format!("[core:gyro] calibrating {key}: lying still, three seconds")),
                _ => {}
            }
        }
    }
    if let Some(bias) = finished {
        let before = book.bias.clone();
        book.bias.insert(key.to_owned(), bias);
        match save(&book) {
            Ok(()) => crate::log::info(&format!("[core:gyro] calibrating {key}: saved (drift {:.2}, {:.2}, {:.2} degrees a second)", bias[0] * DEG, bias[1] * DEG, bias[2] * DEG)),
            Err(error) => {
                crate::log::warn(&format!("[core:gyro] calibrating {key}: couldn't save ({error})"));
                book.bias = before;
                if let Some(run) = book.running.get_mut(key) { run.result = Calibration::Moved; }
            }
        }
    }
    let bias = book.bias.get(key).copied();
    let fixed = calibrated(rad, bias);
    let (pitch, yaw) = (fixed[0] * DEG, fixed[1] * DEG);
    let entry = book.live.entry(key.to_owned()).or_insert((GyroLive::default(), now));
    // The readout rolls over about a fifth of a second, so the numbers can be read.
    let dt = now.saturating_duration_since(entry.1).as_secs_f32().min(0.1);
    let alpha = (dt / 0.2).clamp(0.05, 1.0);
    entry.0.turning += (yaw.abs() - entry.0.turning) * alpha;
    entry.0.up_down += (pitch.abs() - entry.0.up_down) * alpha;
    entry.0.still = entry.0.turning < 1.5 && entry.0.up_down < 1.5;
    entry.0.calibrated = bias.is_some();
    entry.1 = now;
}

/// The live readout of a controller, if it has a gyro and was read in the last second.
pub fn live(key: &str) -> Option<GyroLive> {
    let book = BOOK.lock().unwrap_or_else(|error| error.into_inner());
    book.live.get(key).filter(|(_, at)| at.elapsed() < Duration::from_secs(1)).map(|(live, _)| live.clone())
}

// ——— What the page asks ———

#[derive(Serialize)]
#[serde(rename_all = "camelCase")]
pub struct GyroPage {
    pub live: Option<GyroLive>,
    pub calibration: Option<Calibration>,
}

/// Calibrate a controller's gyro (M3GyroFeel): Core waits until it lies still, then counts three seconds. The page keeps the
/// controller loop reading while it shows (control_live).
#[tauri::command]
pub async fn control_gyro_calibrate(key: String) { start_calibration(&key, Instant::now()); }

/// The gyro's live readout and the calibration's progress for one controller.
#[tauri::command]
pub async fn control_gyro_state(key: String) -> GyroPage { GyroPage { live: live(&key), calibration: calibration(&key) } }

/// "Turn me again" (flick stick's Match your game).
#[tauri::command]
pub async fn control_flick_test(turn: f32) { queue_test_turn(turn); }

#[cfg(test)]
mod tests {
    use super::*;

    fn mouse_tune() -> GyroTune { GyroTune { mode: "mouse".into(), when: "always".into(), smoothing: "off".into(), ..GyroTune::default() } }

    #[test]
    fn turning_left_moves_the_mouse_left_by_the_game_turn() {
        let tune = mouse_tune();
        let mut state = GyroState::default();
        let start = Instant::now();
        let yaw = 10.0 / DEG; // 10 degrees a second to the left
        let mut total = (0.0, 0.0);
        state.step(&tune, Some([0.0, yaw, 0.0]), true, start);
        for n in 1..=100 {
            let out = state.step(&tune, Some([0.0, yaw, 0.0]), true, start + Duration::from_millis(10 * n));
            total.0 += out.mouse.0; total.1 += out.mouse.1;
        }
        // One second at 10 degrees a second, 3× sensitivity, 1840 counts a turn: 10 × 3 × 1840 / 360 = 153 counts left.
        assert!((total.0 + 153.33).abs() < 1.0, "{total:?}");
        assert!(total.1.abs() < 1e-3);
    }

    #[test]
    fn tilting_up_aims_up_at_the_vertical_share_and_invert_flips_it() {
        let mut tune = mouse_tune();
        let mut state = GyroState::default();
        let start = Instant::now();
        state.step(&tune, Some([10.0 / DEG, 0.0, 0.0]), true, start);
        let out = state.step(&tune, Some([10.0 / DEG, 0.0, 0.0]), true, start + Duration::from_millis(10));
        assert!((out.mouse.1 + 1.5333 * 0.8).abs() < 0.01, "{out:?}");
        tune.invert_y = true;
        let out = state.step(&tune, Some([10.0 / DEG, 0.0, 0.0]), true, start + Duration::from_millis(20));
        assert!(out.mouse.1 > 0.0);
    }

    #[test]
    fn off_or_not_switched_on_sends_nothing() {
        let mut state = GyroState::default();
        let start = Instant::now();
        let tune = GyroTune::default();
        assert_eq!(state.step(&tune, Some([1.0, 1.0, 0.0]), true, start), GyroOut::default());
        let tune = mouse_tune();
        assert_eq!(state.step(&tune, Some([1.0, 1.0, 0.0]), false, start + Duration::from_millis(10)), GyroOut::default());
        assert_eq!(state.step(&tune, None, true, start + Duration::from_millis(20)), GyroOut::default());
    }

    #[test]
    fn a_resting_tremor_fades_and_smoothing_steadies_small_moves_only() {
        assert!(tighten(0.3).abs() < 0.3 * 0.6);
        assert_eq!(tighten(5.0), 5.0);
        let mut tune = mouse_tune();
        tune.smoothing = "medium".into();
        let start = Instant::now();
        // Small, alternating shake: smoothed to much less than raw.
        let mut state = GyroState::default();
        let mut raw_sum = 0.0f32;
        let mut out_sum = 0.0f32;
        state.step(&tune, Some([0.0, 0.0, 0.0]), true, start);
        for n in 1..=50u64 {
            let yaw = if n % 2 == 0 { 2.0 } else { -2.0 } / DEG;
            let out = state.step(&tune, Some([0.0, yaw, 0.0]), true, start + Duration::from_millis(10 * n));
            raw_sum += (yaw * DEG * 0.01 * 3.0 * 1840.0 / 360.0).abs();
            out_sum += out.mouse.0.abs();
        }
        assert!(out_sum < raw_sum * 0.5, "{out_sum} vs {raw_sum}");
        // A quick turn passes whole.
        let mut state = GyroState::default();
        state.step(&tune, Some([0.0, 0.0, 0.0]), true, start);
        let out = state.step(&tune, Some([0.0, 90.0 / DEG, 0.0]), true, start + Duration::from_millis(10));
        assert!((out.mouse.0 + 90.0 * 0.01 * 3.0 * 1840.0 / 360.0).abs() < 0.01, "{out:?}");
    }

    #[test]
    fn as_a_stick_it_is_full_at_sixty_degrees_a_second_and_starts_past_the_deadzone() {
        let tune = GyroTune { mode: "stick".into(), when: "always".into(), smoothing: "off".into(), ..GyroTune::default() };
        let mut state = GyroState::default();
        let out = state.step(&tune, Some([0.0, -60.0 / DEG, 0.0]), true, Instant::now()).stick.unwrap();
        assert!((out.0 - 1.0).abs() < 1e-3 && out.1.abs() < 1e-3, "{out:?}");
        let small = state.step(&tune, Some([0.0, -3.0 / DEG, 0.0]), true, Instant::now()).stick.unwrap();
        assert!(small.0 > 0.12 && small.0 < 0.2, "{small:?}");
    }

    #[test]
    fn switch_on_conditions() {
        let mut tune = mouse_tune();
        tune.when = "lt_half".into();
        assert!(!switched_on(&tune, 0.1, true, Some(true)));
        assert!(switched_on(&tune, 0.5, false, None));
        tune.when = "touch".into();
        assert!(switched_on(&tune, 0.0, true, None) && !switched_on(&tune, 1.0, false, None));
        tune.when = "grip".into();
        assert!(!switched_on(&tune, 0.0, false, None) && switched_on(&tune, 0.0, false, Some(true)));
    }

    fn run_flick(flick: &mut Flick, path: &[(f32, f32)], start: Instant) -> f32 {
        let mut total = 0.0;
        for (n, (x, y)) in path.iter().enumerate() { total += flick.step(*x, *y, 1840.0, start + Duration::from_millis(10 * n as u64)); }
        // Let any flick finish.
        for n in 0..20 { total += flick.step(path.last().unwrap().0, path.last().unwrap().1, 1840.0, start + Duration::from_millis(10 * (path.len() + n) as u64)); }
        total
    }

    #[test]
    fn flick_right_faces_right_flick_back_turns_round() {
        let start = Instant::now();
        let mut flick = Flick::default();
        let total = run_flick(&mut flick, &[(0.0, 0.0), (1.0, 0.0)], start);
        assert!((total - 460.0).abs() < 0.5, "{total}");
        let mut flick = Flick::default();
        let total = run_flick(&mut flick, &[(0.0, 0.0), (0.0, -1.0)], start).abs();
        assert!((total - 920.0).abs() < 0.5, "{total}");
        let mut flick = Flick::default();
        let total = run_flick(&mut flick, &[(0.0, 0.0), (-0.7071, 0.7071)], start);
        assert!((total + 230.0).abs() < 0.5, "{total}");
    }

    #[test]
    fn rolling_the_stick_keeps_turning_and_letting_go_stops() {
        let start = Instant::now();
        let mut flick = Flick::default();
        // Flick ahead (no turn), then roll a quarter turn clockwise.
        let mut path = vec![(0.0, 1.0)];
        for step in 1..=9 { let a = (step as f32 * 10.0) / DEG; path.push((a.sin(), a.cos())); }
        let total = run_flick(&mut flick, &path, start);
        assert!((total - 460.0).abs() < 1.0, "{total}");
        assert!(flick.step(0.0, 0.0, 1840.0, start + Duration::from_secs(2)).abs() < 1e-3);
        assert!(flick.held.is_none());
    }

    #[test]
    fn wrap_and_bearing() {
        assert!((bearing(1.0, 0.0) - 90.0).abs() < 1e-3);
        assert!((bearing(0.0, -1.0).abs() - 180.0).abs() < 1e-3);
        assert!((wrap(350.0) + 10.0).abs() < 1e-3);
        assert!((wrap(-190.0) - 170.0).abs() < 1e-3);
    }

    #[test]
    fn calibration_waits_for_still_then_holds_three_seconds() {
        let start = Instant::now();
        let mut run = Calibrator::new(start);
        // Moving about for a second: still waiting.
        for n in 0..100u64 { run.sample([0.0, if n % 2 == 0 { 0.5 } else { -0.5 }, 0.0], start + Duration::from_millis(10 * n)); }
        assert_eq!(run.result, Calibration::Waiting);
        // Set down: a small steady drift.
        let drift = [0.01, -0.02, 0.005];
        let mut t = 1000u64;
        while t < 5000 { run.sample(drift, start + Duration::from_millis(t)); t += 10; }
        assert_eq!(run.result, Calibration::Done);
        let bias = run.bias.unwrap();
        for axis in 0..3 { assert!((bias[axis] - drift[axis]).abs() < 1e-4); }
        assert_eq!(calibrated(drift, Some(bias)).iter().map(|v| v.abs()).fold(0.0f32, f32::max) < 1e-4, true);
    }

    #[test]
    fn a_bump_while_holding_changes_nothing() {
        let start = Instant::now();
        let mut run = Calibrator::new(start);
        let mut t = 0u64;
        while t < 1500 { run.sample([0.0; 3], start + Duration::from_millis(t)); t += 10; }
        assert!(matches!(run.result, Calibration::Holding { .. }));
        run.sample([0.0, 0.2, 0.0], start + Duration::from_millis(t));
        assert_eq!(run.result, Calibration::Moved);
        assert!(run.bias.is_none());
    }

    #[test]
    fn match_your_game_turns_once_round_after_the_game_is_back() {
        queue_test_turn(1840.0);
        let start = Instant::now();
        assert_eq!(test_turn(start, false), 0.0);
        let mut total = 0.0;
        for n in 0..300u64 { total += test_turn(start + Duration::from_millis(10 * n), true); }
        assert!((total - 1840.0).abs() < 0.5, "{total}");
        assert_eq!(test_turn(start + Duration::from_secs(5), true), 0.0);
    }

    #[test]
    fn sanitize_clamps() {
        let mut tune = GyroTune { mode: "laser".into(), when: "x".into(), sensitivity: 99.0, vertical: f32::NAN, turn: 1.0, ..GyroTune::default() };
        tune.sanitize();
        assert_eq!((tune.mode.as_str(), tune.when.as_str(), tune.sensitivity, tune.vertical, tune.turn), ("off", "lt_half", 10.0, 80.0, 100.0));
    }
}
