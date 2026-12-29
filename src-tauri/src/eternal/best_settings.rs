//! Core 3.4.0, "Best emulator settings for each game, picked during Warp" (Vonn, 27 Dec 2026, 2:09 AM ET, his words: "when
//! booting an emulated game the best emulator settings for it should be selected during warp"). The five points he was told
//! and hasn't objected to:
//!
//! 1. Per game by its id (Core's game id, which stands for the disc serial or title the scan found), never by name. What
//!    each emulator already knows about a game stays its own: PCSX2's GameIndex, Dolphin's GameSettings, DuckStation's
//!    database and RPCS3's recommended settings (rpcs3_database.rs) are applied by those emulators or by Core's own per-game
//!    modules, and nothing here switches them off. The map of sources per emulator is in the emu slice's notes.
//! 2. Learnt from his PC, one step at a time: each launch's frame rate is kept against the game's own rate (25, 30, 50 or
//!    60, read from the launch itself). Slow last time: one step down in render scale. Full speed for three launches in a
//!    row: one step back up, never past what fills the TV. A level that ran slow is never tried again (no going back and
//!    forth). Only the render scale changes, one thing at a time, and every change is logged `[core:best]`.
//! 3. Order: his own choice for the game (a game-level Made for this TV switch), then the game's known fixes (those modules
//!    run after this and win; PS3, whose scale RPCS3's database sets, isn't scaled by Core at all), then what was learnt,
//!    then the console's settings (picture.rs `tuned`).
//! 4. Worked out before Warp: the pick is a lookup in what was learnt, kept in memory from the first read, so Warp isn't
//!    longer. It rides on picture.rs's plan, so it is for one launch only, journaled and put back exactly like today. Only
//!    the render scale is ever picked, which RetroAchievements' hardcore allows (`HARDCORE_ALLOWED`).
//! 5. The game's page shows what was picked, with a switch off per game (small rows in Emulation graphics, picture.tsx).
//!
//! What's learnt lives in Core's own folder (best-settings.json): temp file and rename, the previous copy kept, never
//! written before it was read, never an emptied list over a full one, never in OneDrive.
use serde::{Deserialize, Serialize};
use std::collections::HashMap;
use std::path::PathBuf;
use std::sync::{LazyLock, Mutex};
use std::time::{Duration, Instant};

/// The lowest step below the console's scale.
pub const MIN_STEP: i32 = -3;
/// Launches in a row at full speed before one step up.
pub const STEADY_TO_RISE: u32 = 3;
/// A launch shorter than this (two-second samples) teaches nothing.
pub const MIN_SAMPLES: usize = 60;
/// What Core may change for a game while hardcore is on: the render scale only. Nothing else is ever picked (the code has no
/// other setting to change), so the list is held by the test alone (join of 3.4.0: no unused-constant warning).
#[cfg(test)]
pub const HARDCORE_ALLOWED: [&str; 1] = ["scale"];

#[derive(Serialize, Deserialize, Clone, Debug, Default, PartialEq)]
#[serde(rename_all = "camelCase", default)]
pub struct Learned {
    /// Steps from the console's scale (negative: lower).
    pub step: i32,
    /// Never back up past this step: it ran slow there.
    pub ceiling: Option<i32>,
    /// Launches in a row at full speed since the last change.
    pub steady: u32,
    /// The game's own frame rate, once read (25, 30, 50 or 60).
    pub target: Option<u32>,
    /// The last change, in words, for the game's page.
    pub last: Option<String>,
    /// When it changed (seconds since 1970).
    pub at: u64,
}

#[derive(Clone, Copy, Debug, PartialEq)]
pub struct Sample { pub fps: f64, pub low: f64 }

#[derive(Clone, Copy, Debug, PartialEq, Eq)]
pub enum Verdict { Slow, Room, Fine, TooShort }

/// A frame rate snapped to the console rates Core knows; above 66 (an unlocked or high-refresh game) nothing is learnt.
pub fn snap(fps: f64) -> Option<u32> {
    if !(fps.is_finite() && fps > 10.0 && fps <= 66.0) { return None; }
    [25u32, 30, 50, 60].into_iter().find(|rate| (fps - f64::from(*rate)).abs() <= f64::from(*rate) * 0.12)
}

/// The game's own rate from one launch: the 90th percentile of its frame rate, snapped.
pub fn target_of(samples: &[Sample]) -> Option<u32> {
    if samples.is_empty() { return None; }
    let mut fps: Vec<f64> = samples.iter().map(|sample| sample.fps).collect();
    fps.sort_by(|a, b| a.partial_cmp(b).unwrap_or(std::cmp::Ordering::Equal));
    snap(fps[(fps.len() * 9 / 10).min(fps.len() - 1)])
}

/// One launch against the game's rate: slow when more than a tenth of it ran under 90%; room when its slowest frames
/// (the 1% low) almost never dropped under 90%.
pub fn judge(samples: &[Sample], known: Option<u32>) -> (Verdict, Option<u32>) {
    if samples.len() < MIN_SAMPLES { return (Verdict::TooShort, known); }
    let Some(target) = known.or_else(|| target_of(samples)) else { return (Verdict::TooShort, None) };
    let line = f64::from(target) * 0.9;
    let count = samples.len() as f64;
    let slow = samples.iter().filter(|sample| sample.fps < line).count() as f64 / count;
    let dips = samples.iter().filter(|sample| sample.low < line).count() as f64 / count;
    let verdict = if slow > 0.10 { Verdict::Slow } else if dips <= 0.01 { Verdict::Room } else { Verdict::Fine };
    (verdict, Some(target))
}

/// The next step after a launch. `max_up`: how many steps above the console's scale still fit the TV.
pub fn next(learned: &Learned, verdict: Verdict, target: Option<u32>, max_up: i32, now: u64) -> Learned {
    let mut out = Learned { target: learned.target.or(target), ..learned.clone() };
    match verdict {
        Verdict::TooShort => {}
        Verdict::Fine => out.steady = 0,
        Verdict::Slow => {
            out.steady = 0;
            out.ceiling = Some(out.ceiling.map_or(learned.step - 1, |ceiling| ceiling.min(learned.step - 1)));
            if learned.step > MIN_STEP {
                out.step = learned.step - 1;
                out.last = Some(format!("One step lower: it ran under {} fps last time", out.target.unwrap_or(60)));
                out.at = now;
            }
        }
        Verdict::Room => {
            out.steady = learned.steady + 1;
            let top = out.ceiling.map_or(max_up, |ceiling| ceiling.min(max_up));
            if out.steady >= STEADY_TO_RISE && learned.step < top {
                out.step = learned.step + 1;
                out.steady = 0;
                out.last = Some(format!("One step higher: {STEADY_TO_RISE} launches at full speed"));
                out.at = now;
            }
        }
    }
    out
}

/// The step to use at this launch, by point 3's order: none when he turned it off for the game or chose the game's own
/// picture himself.
pub fn step_for(learned: Option<&Learned>, off: bool, own_choice: bool) -> i32 {
    if off || own_choice { return 0; }
    learned.map_or(0, |learned| learned.step.clamp(MIN_STEP, 8))
}

// ——— Kept in Core's folder ———

fn path() -> Option<PathBuf> { super::core_folders::root().map(|root| root.join("best-settings.json")) }

struct Store { loaded: bool, games: HashMap<String, Learned> }
static STORE: LazyLock<Mutex<Store>> = LazyLock::new(|| Mutex::new(Store { loaded: false, games: HashMap::new() }));

fn with_store<T>(work: impl FnOnce(&mut HashMap<String, Learned>) -> T) -> T {
    let mut store = STORE.lock().unwrap_or_else(|error| error.into_inner());
    if !store.loaded {
        store.games = path().and_then(|path| std::fs::read_to_string(path).ok())
            .and_then(|text| serde_json::from_str(&text).ok()).unwrap_or_default();
        store.loaded = true;
    }
    work(&mut store.games)
}

fn save(games: &HashMap<String, Learned>) -> Result<(), String> {
    let path = path().ok_or("Core's folder isn't there")?;
    if super::core_folders::is_onedrive(&path) { return Err("Core's folder is in OneDrive".into()); }
    if games.is_empty() && std::fs::metadata(&path).is_ok_and(|meta| meta.len() > 2) { return Err("an empty list never replaces a full one".into()); }
    if let Some(parent) = path.parent() { std::fs::create_dir_all(parent).map_err(|error| error.to_string())?; }
    let text = serde_json::to_vec_pretty(games).map_err(|error| error.to_string())?;
    let temp = path.with_extension("json.tmp");
    std::fs::write(&temp, text).map_err(|error| error.to_string())?;
    if path.is_file() { let _ = std::fs::copy(&path, path.with_extension("json.previous")); }
    std::fs::rename(&temp, &path).map_err(|error| error.to_string())
}

/// What was learnt for one game (read once, then kept in memory: the lookup at launch costs nothing).
pub fn learned(game: &str) -> Option<Learned> { with_store(|games| games.get(game).cloned()) }

/// His switch on the game's page (Settings: `aster.eternal.bestSettingsOff`, the games he turned it off for).
pub fn turned_off(settings: &crate::store::Settings, game: &str) -> bool {
    settings.aster.as_ref().and_then(|aster| aster.get("eternal")).and_then(|eternal| eternal.get("bestSettingsOff"))
        .and_then(|list| list.as_array()).is_some_and(|list| list.iter().any(|entry| entry.as_str() == Some(game)))
}

fn now() -> u64 { std::time::SystemTime::now().duration_since(std::time::UNIX_EPOCH).map_or(0, |time| time.as_secs()) }

// ——— Watching one launch ———

/// Watches the game's frame rate while its emulator runs (PresentMon, only where he approved it) and learns from it when
/// the emulator closes. `max_up`: steps above the console's scale that still fit the TV.
pub fn watch(game: String, exe: String, max_up: i32) {
    let _ = std::thread::Builder::new().name("core-best-settings".into()).spawn(move || {
        let status = crate::eternal::presentmon::status();
        if !status.approved {
            crate::log::info(&format!("[core:best] {game}: nothing learnt this time, the frame-rate reader isn't approved on this PC"));
            return;
        }
        // Warp and the emulator's own start screens first.
        std::thread::sleep(Duration::from_secs(30));
        let started = Instant::now();
        let mut samples = Vec::new();
        let mut gone = 0;
        while started.elapsed() < Duration::from_secs(8 * 3600) {
            let pids = crate::eternal::procs::pids_named(&exe);
            if pids.is_empty() { gone += 1; if gone >= 3 { break; } } else {
                gone = 0;
                if let Some(reading) = crate::eternal::presentmon::reading().filter(|reading| pids.contains(&reading.pid)) {
                    samples.push(Sample { fps: reading.fps, low: reading.low });
                }
            }
            std::thread::sleep(Duration::from_secs(2));
        }
        learn(&game, &samples, max_up);
    });
}

fn learn(game: &str, samples: &[Sample], max_up: i32) {
    let result = with_store(|games| {
        let before = games.get(game).cloned().unwrap_or_default();
        let (verdict, target) = judge(samples, before.target);
        let after = next(&before, verdict, target, max_up, now());
        let changed = after != before;
        if changed { games.insert(game.to_owned(), after.clone()); }
        (verdict, before, after, changed.then(|| save(games)))
    });
    let (verdict, before, after, saved) = result;
    let words = match verdict { Verdict::Slow => "ran slow", Verdict::Room => "full speed", Verdict::Fine => "mostly full speed", Verdict::TooShort => "too short to learn from" };
    crate::log::info(&format!("[core:best] {game}: {} samples, {words} (target {} fps); step {} -> {}{}", samples.len(),
        after.target.map_or("unknown".into(), |rate| rate.to_string()), before.step, after.step,
        after.last.as_deref().filter(|_| after.step != before.step).map(|line| format!(" ({line})")).unwrap_or_default()));
    if let Some(Err(error)) = saved { crate::log::warn(&format!("[core:best] {game}: what was learnt wasn't kept ({error})")); }
}

/// For the game's page: what Core picks at its next start.
#[derive(Serialize, Clone, Debug, Default, PartialEq)]
#[serde(rename_all = "camelCase")]
pub struct Pick {
    pub off: bool,
    pub own: bool,
    pub step: i32,
    pub scale: Option<u32>,
    pub line: String,
}

pub fn pick_words(off: bool, own: bool, learned: Option<&Learned>) -> String {
    if off { return "Off: the console's settings only".into(); }
    if own { return "Your own choice for this game comes first".into(); }
    match learned {
        Some(learned) if learned.step != 0 => learned.last.clone().unwrap_or_else(|| "Learnt from your earlier launches".into()),
        Some(learned) if learned.steady > 0 => format!("The console's settings; {} of {STEADY_TO_RISE} launches at full speed so far", learned.steady),
        _ => "The console's settings for now; Core learns from each launch".into(),
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    fn run(fps: f64, low: f64, n: usize) -> Vec<Sample> { (0..n).map(|_| Sample { fps, low }).collect() }

    #[test]
    fn rates_snap_to_console_rates_and_unlocked_games_teach_nothing() {
        assert_eq!(snap(59.9), Some(60));
        assert_eq!(snap(29.7), Some(30));
        assert_eq!(snap(49.8), Some(50));
        assert_eq!(snap(120.0), None);
        assert_eq!(snap(42.0), None);
        let mut mixed = run(60.0, 58.0, 90);
        mixed.extend(run(41.0, 30.0, 10));
        assert_eq!(target_of(&mixed), Some(60), "the 90th percentile, not the dips");
        assert_eq!(target_of(&run(30.0, 29.0, 80)), Some(30), "a 30 fps game is judged against 30");
    }

    #[test]
    fn a_launch_is_slow_room_or_fine() {
        assert_eq!(judge(&run(60.0, 59.0, 20), None).0, Verdict::TooShort);
        let mut slow = run(60.0, 58.0, 80);
        slow.extend(run(45.0, 35.0, 20));
        assert_eq!(judge(&slow, Some(60)), (Verdict::Slow, Some(60)));
        assert_eq!(judge(&run(60.0, 59.0, 100), None), (Verdict::Room, Some(60)));
        let mut dips = run(60.0, 59.0, 95);
        dips.extend(run(59.0, 40.0, 5));
        assert_eq!(judge(&dips, Some(60)).0, Verdict::Fine);
        assert_eq!(judge(&run(30.0, 29.0, 100), None), (Verdict::Room, Some(30)), "a 30 fps game at 30 isn't slow");
    }

    #[test]
    fn one_step_at_a_time_never_back_up_to_a_level_that_ran_slow() {
        let start = Learned::default();
        let down = next(&start, Verdict::Slow, Some(60), 1, 10);
        assert_eq!((down.step, down.ceiling, down.target), (-1, Some(-1), Some(60)));
        assert!(down.last.as_deref().unwrap().starts_with("One step lower"));
        let mut state = down.clone();
        for _ in 0..5 { state = next(&state, Verdict::Room, Some(60), 1, 20); }
        assert_eq!(state.step, -1, "the ceiling keeps it below the level that ran slow");
        let mut fresh = Learned::default();
        for _ in 0..2 { fresh = next(&fresh, Verdict::Room, Some(60), 1, 30); }
        assert_eq!(fresh.step, 0);
        fresh = next(&fresh, Verdict::Room, Some(60), 1, 30);
        assert_eq!((fresh.step, fresh.steady), (1, 0), "three launches at full speed: one step up");
        for _ in 0..6 { fresh = next(&fresh, Verdict::Room, Some(60), 1, 30); }
        assert_eq!(fresh.step, 1, "never past what fills the TV");
        let fine = next(&Learned { steady: 2, ..Learned::default() }, Verdict::Fine, Some(60), 1, 40);
        assert_eq!(fine.steady, 0);
        let mut floor = Learned { step: MIN_STEP, ..Learned::default() };
        floor = next(&floor, Verdict::Slow, Some(60), 0, 50);
        assert_eq!(floor.step, MIN_STEP);
    }

    #[test]
    fn his_choice_and_his_switch_come_first_and_hardcore_allows_only_the_scale() {
        let learned = Learned { step: -2, ..Learned::default() };
        assert_eq!(step_for(Some(&learned), false, false), -2);
        assert_eq!(step_for(Some(&learned), true, false), 0);
        assert_eq!(step_for(Some(&learned), false, true), 0);
        assert_eq!(step_for(None, false, false), 0);
        assert_eq!(HARDCORE_ALLOWED, ["scale"]);
        assert_eq!(pick_words(true, false, Some(&learned)), "Off: the console's settings only");
        assert!(pick_words(false, false, None).contains("learns"));
    }
}
