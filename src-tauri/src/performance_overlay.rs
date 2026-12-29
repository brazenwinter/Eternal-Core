//! The performance overlay (Andrea, 27 Dec): a button of the Control Center, right after «Close game», turns it on and off.
//! Its options (28 Dec) are one of the four levels of Playhub, whose heir Aster is: everything; frame rate, processor and
//! graphics card; frame rate and graph; frame rate alone; how solid the background is, and the colour of the words.
//! What was chosen stays, also for the next game.
//!
//! The frames are counted by Windows (frame_meter.rs), so for any game and with nothing put inside it; where Windows
//! does not say, by the library that may already be in the game (in_game.rs). The overlay itself is a small window of
//! Aster's own over the game (in_game_line.rs), or a picture in the game's own frame where no window can be seen.
//!
//! One thread, only while the overlay is on.
pub(crate) mod picture;

use std::{collections::VecDeque, sync::{atomic::{AtomicBool, AtomicU32, AtomicU8, Ordering}, Mutex}, time::{Duration, Instant}};

use tauri::{AppHandle, Emitter, Manager};
use windows_sys::Win32::{Foundation::HWND, UI::WindowsAndMessaging::GetForegroundWindow};

use crate::{frame_meter::Meter, in_game::{frequency, sized, ticks, unit, Pixels, WHITE}, store::AppState, system_monitor::{Load, LoadMeter}};
use picture::{Face, Look, Strip};

/// The numbers change this often: faster cannot be read.
const READING: Duration = Duration::from_millis(500);
const TICK: Duration = Duration::from_millis(250);
const REST: Duration = Duration::from_secs(1);
/// How often the graph gets its new frames: Windows has them ready about as often (frame_meter.rs). The window then moves
/// the line by itself, with the screen.
const FRESH: Duration = Duration::from_millis(50);
/// In a game's own frame every new picture is copied by the game: thirty a second, and no more.
const FRESH_INSIDE: Duration = Duration::from_millis(33);
/// What the graph shows, in seconds.
const GRAPH: f64 = 5.0;
/// Longer than this between two frames: the game stood still, it was not a slow frame.
const PAUSE: f64 = 3.0;
/// How long a game may cover the overlay before the player is told why: the library may still be on its way.
const COVERED: Duration = Duration::from_secs(8);

#[derive(Clone, Copy, Debug, PartialEq)]
enum Level { Off, Fps, Graph, Usage, Full }

static LEVEL: AtomicU8 = AtomicU8::new(0);
/// The background out of 255, then the colour: solid and white where nothing was chosen.
static LOOK: AtomicU32 = AtomicU32::new(0xFF << 24 | WHITE);
static RUNNING: AtomicBool = AtomicBool::new(false);
/// How tall the overlay is in the game's own picture, for the achievement under it.
static INSIDE: AtomicU32 = AtomicU32::new(0);

fn level() -> Level {
    match LEVEL.load(Ordering::Acquire) { 1 => Level::Fps, 2 => Level::Graph, 3 => Level::Usage, 4 => Level::Full, _ => Level::Off }
}

fn chosen(prefs: Option<&serde_json::Value>) -> Level {
    match prefs.and_then(|prefs| prefs.get("performanceOverlay")).and_then(serde_json::Value::as_str) {
        Some("fps") => Level::Fps, Some("graph") => Level::Graph, Some("usage") => Level::Usage, Some("full") => Level::Full, _ => Level::Off,
    }
}

fn look() -> Look {
    let packed = LOOK.load(Ordering::Acquire);
    Look { colour: packed & 0xFF_FF_FF, back: packed >> 24 }
}

/// Anything that is not one of the choices is the look of the beginning.
fn chosen_look(prefs: Option<&serde_json::Value>) -> Look {
    let value = |name: &str| prefs.and_then(|prefs| prefs.get(name));
    let back = value("performanceOverlayBackground").and_then(serde_json::Value::as_f64).unwrap_or(100.0).clamp(0.0, 100.0);
    // Those of the subtitles.
    let colour = match value("performanceOverlayColor").and_then(serde_json::Value::as_str) {
        Some("yellow") => 0xFF_E2_5B, Some("green") => 0x9D_FF_82, Some("cyan") => 0x9A_F4_FF, _ => WHITE,
    };
    Look { colour, back: (back * 2.55).round() as u32 }
}

pub(crate) fn inside_height() -> u32 { INSIDE.load(Ordering::Acquire) }

/// At the start of Aster, and whenever its settings are saved.
pub(crate) fn follow(app: &AppHandle) {
    let (next, look) = {
        let state = app.state::<AppState>();
        let user = state.user.lock().unwrap_or_else(|error| error.into_inner());
        (chosen(user.settings.aster.as_ref()), chosen_look(user.settings.aster.as_ref()))
    };
    // Core: two overlays never run; Core's own (eternal/perf_overlay.rs) wins (eternal/aster_guards.rs `ASTER_OVERLAY`).
    let next = if crate::eternal::aster_guards::ASTER_OVERLAY { next } else { Level::Off };
    LOOK.store(look.back << 24 | look.colour, Ordering::Release);
    if LEVEL.swap(next as u8, Ordering::AcqRel) != next as u8 { crate::log::info(&format!("performance overlay: {next:?}")); }
    if next == Level::Off || RUNNING.swap(true, Ordering::AcqRel) { return; }
    let copy = app.clone();
    let started = std::thread::Builder::new().name("Aster performance overlay".into()).spawn(move || {
        run(&copy);
        RUNNING.store(false, Ordering::Release);
        // Turned on again while this one was leaving.
        if level() != Level::Off { follow(&copy); }
    });
    if started.is_err() { RUNNING.store(false, Ordering::Release); }
}

fn run(app: &AppHandle) {
    // The place of a window is asked in real pixels.
    unsafe { windows_sys::Win32::UI::HiDpi::SetThreadDpiAwarenessContext(windows_sys::Win32::UI::HiDpi::DPI_AWARENESS_CONTEXT_PER_MONITOR_AWARE_V2) };
    let mut watched: Option<Watched> = None;
    loop {
        let mut followed = None;
        let level = level();
        if level == Level::Off { break; }
        let front = unsafe { GetForegroundWindow() };
        // Under the panel the front is the panel's: the game stays the one that is followed.
        // What is on the screen now is not what was chosen: gone, before the panel closes over the game again.
        if let Some(watched) = watched.as_mut().filter(|watched| watched.shown.as_ref().is_some_and(|shown| (shown.level, shown.look) != (level, look()))) { watched.clear(); }
        let game = if crate::guide::presented() { None } else { crate::launcher::game_and_pid(front).filter(|(id, _)| !id.starts_with("app:")) };
        if let Some((id, pid)) = game {
            if watched.as_ref().is_none_or(|watched| watched.pid != pid || !watched.alive()) {
                // First the end of the one before: two never count, nor draw, together.
                drop(watched.take());
                watched = crate::launch_curtain::live_process_creation(pid).map(|birth| Watched::new(id, pid, birth));
            }
            if let Some(watched) = watched.as_mut() { watched.tick(app, level, front); }
            followed = Some(front);
        } else if let Some(other) = watched.as_mut() {
            // Nobody looked while the game was not in front: what came meanwhile says nothing of its single frames.
            other.counted = None;
            let now = ticks();
            other.away = (if now - other.away.1 > frequency() * 3 / 2 { now } else { other.away.0 }, now);
            if other.frames.even { other.frames = Frames::default(); }
            if !other.alive() { watched = None; }
        }
        match watched.as_mut() { Some(watched) => watched.rest(followed), None => std::thread::sleep(REST) }
    }
}

struct Watched {
    id: String,
    pid: u32,
    birth: u64,
    meter: Option<Meter>,
    frames: Frames,
    /// The library's own count at the last look, for when Windows does not say.
    counted: Option<(i32, i64)>,
    /// The last time the game was not in front, from when to when.
    away: (i64, i64),
    began: Instant,
    load: Option<LoadMeter>,
    loaded: Option<(Load, Instant)>,
    read: Option<(Numbers, Instant)>,
    shown: Option<Shown>,
    own: Option<Own>,
    covered: Option<Instant>,
}

/// The overlay in the game's own frame: made here whole, and only copied there.
struct Own { serial: u64, face: Face, strip: Option<Strip>, pixels: Pixels, margin: u32 }

impl Own {
    fn show(&mut self, frames: &Frames) {
        if let Some(strip) = &mut self.strip {
            strip.frames(&frames.listed(), frames.even);
            strip.draw(&self.face, ticks(), &mut self.pixels.data);
        }
        // Colours alone, as the library wants them.
        for pixel in &mut self.pixels.data { *pixel &= 0xFF_FF_FF; }
        crate::in_game::draw(self.serial, Some((&self.pixels, self.margin)));
    }
}

/// What is on the screen now, and where: the same is not made twice.
#[derive(PartialEq)]
struct Shown { level: Level, look: Look, text: Vec<String>, height: u32, inside: Option<u64>, window: isize }

impl Drop for Watched { fn drop(&mut self) { self.clear(); } }

impl Watched {
    fn new(id: String, pid: u32, birth: u64) -> Self {
        let meter = Meter::open(pid, birth);
        Self { id, pid, birth, meter, frames: Frames::default(), counted: None, away: (0, 0), began: Instant::now(), load: None, loaded: None, read: None, shown: None, own: None, covered: None }
    }
    fn alive(&self) -> bool { crate::launch_curtain::live_process_creation(self.pid) == Some(self.birth) }

    fn clear(&mut self) {
        crate::in_game_line::clear();
        self.own = None;
        if let Some(serial) = self.shown.take().and_then(|shown| shown.inside) { crate::in_game::draw(serial, None); }
        INSIDE.store(0, Ordering::Release);
    }

    fn tick(&mut self, app: &AppHandle, level: Level, front: HWND) {
        let library = crate::in_game::inside(&self.id, self.pid);
        self.count(front, library.as_ref());
        // The launch is still Aster's own screen.
        if crate::launch_curtain::watching(&self.id) { return self.clear(); }
        self.covered(app, library.as_ref().is_some_and(|library| library.can));
        let inside = library.filter(|library| library.draws);
        let Some(height) = inside.as_ref().map(|library| library.height).or_else(|| crate::in_game_line::area(front).map(|area| (area.bottom - area.top) as u32)) else { return self.clear() };

        let due = self.read.as_ref().is_none_or(|(_, at)| at.elapsed() >= READING);
        if due { self.read = Some((self.numbers(level), Instant::now())); }
        let (look, serial, window) = (look(), inside.as_ref().map(|library| library.serial), front as isize);
        let same = self.shown.as_ref().is_some_and(|shown| (shown.level, shown.look, shown.height, shown.inside, shown.window) == (level, look, height, serial, window));
        // The graph alone moves between two readings.
        if same && !due { return self.move_graph(); }
        let Some((numbers, _)) = &self.read else { return };
        let language = app.state::<AppState>().user.lock().unwrap_or_else(|error| error.into_inner()).settings.language.clone();
        let next = Shown { level, look, text: parts(level, numbers, &language), height, inside: serial, window };
        if self.shown.as_ref() == Some(&next) { return self.move_graph(); }
        // A game copies its pixels as they are: nothing can be seen through there.
        let look = if serial.is_some() { Look { back: 255, ..look } } else { look };
        let Some(face) = picture::face(level, &next.text, look, height, serial.is_some()) else { return };
        let margin = sized(18.0, unit(height, 3.0)) as u32;
        // In one place at a time.
        if self.shown.as_ref().is_some_and(|shown| shown.inside != serial) { self.clear(); }
        self.shown = Some(next);
        let Some(serial) = serial else {
            crate::in_game_line::set(crate::in_game_line::Line { window, margin: margin as i32, face });
            return self.move_graph();
        };
        INSIDE.store(face.height + margin, Ordering::Release);
        // The same line goes on under the new words.
        let before = self.own.take().and_then(|own| own.strip).filter(|strip| strip.fits(&face));
        let strip = before.or_else(|| face.graph.map(|place| Strip::new(place, look)));
        self.own.insert(Own { serial, strip, pixels: face.pixels(), face, margin }).show(&self.frames);
    }

    /// How often what is shown wants new frames: never, where there is no graph.
    fn pace(&self) -> Option<Duration> {
        self.shown.as_ref().filter(|shown| shown.level != Level::Fps).map(|shown| if shown.inside.is_some() { FRESH_INSIDE } else { FRESH })
    }

    fn move_graph(&mut self) {
        if self.pace().is_none() { return; }
        if let Some(own) = &mut self.own { own.show(&self.frames); } else { crate::in_game_line::frames(self.frames.listed(), self.frames.even); }
    }

    /// Until the next look. The frames keep coming to the graph meanwhile, if the game is the one in front.
    fn rest(&mut self, front: Option<HWND>) {
        let began = Instant::now();
        while let Some(left) = TICK.checked_sub(began.elapsed()).filter(|left| !left.is_zero()) {
            let Some((front, pace)) = front.zip(self.pace()) else { return std::thread::sleep(left) };
            std::thread::sleep(pace.min(left));
            if crate::guide::presented() || unsafe { GetForegroundWindow() } != front { return; }
            self.gather(front);
            self.move_graph();
        }
    }

    /// The frames since the last look, as Windows tells them.
    fn gather(&mut self, front: HWND) {
        if let Some(meter) = &self.meter {
            meter.look(front as isize);
            let mut fresh = Vec::new();
            meter.stamps(self.frames.last(), &mut fresh);
            if !fresh.is_empty() {
                if self.frames.even { self.frames = Frames::default(); }
                for stamp in fresh {
                    // Stopped by the panel, or by itself behind another program: that was not a slow frame.
                    let last = self.frames.last();
                    if last != 0 && stamp - last > frequency() / 10 && last < self.away.1 && stamp > self.away.0 { self.frames.close(stamp); }
                    self.frames.push(stamp);
                }
            }
        }
    }

    /// The same, or as many as the library counted where Windows says nothing.
    fn count(&mut self, front: HWND, library: Option<&crate::in_game::Inside>) {
        self.gather(front);
        let now = library.map(|library| (library.frames, library.last));
        let before = std::mem::replace(&mut self.counted, now);
        let silent = self.meter.as_ref().is_none_or(Meter::failed) || self.frames.stale(ticks()) && self.began.elapsed() > Duration::from_secs(3);
        if !silent && !self.frames.even { return; }
        // Only how many there were and when the last one was: as if they had come one as far from the other.
        let (Some(before), Some(now)) = (before, now) else { return };
        let (frames, since) = (now.0.wrapping_sub(before.0), now.1 - before.1);
        if frames <= 0 || since <= 0 || before.1 == 0 || frames > 10_000 { return; }
        if !self.frames.even { self.frames = Frames { even: true, ..Frames::default() }; self.frames.push(before.1); }
        if self.frames.last() > before.1 { return; }
        for frame in 1..=i64::from(frames) { self.frames.push(before.1 + since * frame / i64::from(frames)); }
    }

    fn numbers(&mut self, level: Level) -> Numbers {
        let busy = matches!(level, Level::Usage | Level::Full);
        if busy && self.loaded.as_ref().is_none_or(|(_, at)| at.elapsed() >= Duration::from_secs(1)) {
            let meter = self.load.get_or_insert_with(LoadMeter::new);
            self.loaded = Some((meter.read(), Instant::now()));
        }
        Numbers { fps: self.frames.rate(ticks()), load: self.loaded.as_ref().filter(|_| busy).map(|(load, _)| load.clone()).unwrap_or_default() }
    }

    /// A game that has the screen to itself shows no window of others, and Aster is not in its picture.
    fn covered(&mut self, app: &AppHandle, inside: bool) {
        let mut screen = 0;
        unsafe { windows_sys::Win32::UI::Shell::SHQueryUserNotificationState(&mut screen) };
        if inside || screen != 3 { self.covered = None; return; }
        let since = *self.covered.get_or_insert_with(Instant::now);
        if since.elapsed() < COVERED || !crate::screen_truth::hides_others(unsafe { windows_sys::Win32::UI::WindowsAndMessaging::GetForegroundWindow() }) { return; }
        // Once for each game, for as long as Aster runs.
        static TOLD: Mutex<Vec<String>> = Mutex::new(Vec::new());
        let mut told = TOLD.lock().unwrap_or_else(|error| error.into_inner());
        if told.contains(&self.id) { return; }
        told.push(self.id.clone());
        crate::log::info(&format!("performance overlay: {} has the screen to itself, the overlay cannot be seen", self.id));
        let _ = app.emit_to("main", "performance-overlay-covered", &self.id);
    }
}

// ---- The frames.

#[derive(Default)]
struct Frames { stamps: VecDeque<i64>, /// From the library's count: nothing is known of a single frame.
    even: bool }

impl Frames {
    fn last(&self) -> i64 { self.stamps.back().copied().unwrap_or(0) }
    fn listed(&self) -> Vec<i64> { self.stamps.iter().copied().collect() }
    fn push(&mut self, stamp: i64) {
        if stamp <= self.last() { return; }
        self.stamps.push_back(stamp);
        // One more second than the graph shows: the line comes in from beyond its edge.
        let oldest = stamp - ((GRAPH + 1.0) * frequency() as f64) as i64;
        while self.stamps.len() > 16_384 || self.stamps.front().is_some_and(|first| *first < oldest) { self.stamps.pop_front(); }
    }
    /// The time the game was stopped is taken out: the frames before it go up to the one that comes now.
    fn close(&mut self, stamp: i64) {
        let count = self.stamps.len();
        let usual = if count > 1 { self.stamps[count - 1] - self.stamps[count - 2] } else { 0 };
        let out = stamp - usual - self.last();
        for old in &mut self.stamps { *old += out; }
    }
    fn stale(&self, now: i64) -> bool { now - self.last() > 2 * frequency() }
    /// Over the last second of frames there were. None while the game shows none.
    fn rate(&self, now: i64) -> Option<f64> {
        if self.stale(now) { return None; }
        let from = self.last() - frequency();
        let first = self.stamps.partition_point(|stamp| *stamp < from);
        let count = self.stamps.len() - first;
        // Fewer than a frame every second and more: the one before counts too.
        let first = if count < 2 { first.checked_sub(1)? } else { first };
        let span = self.last() - self.stamps[first];
        (span > 0 && span <= (PAUSE * frequency() as f64) as i64).then(|| (self.stamps.len() - 1 - first) as f64 * frequency() as f64 / span as f64)
    }
}

// ---- The words.

#[derive(Default)]
struct Numbers { fps: Option<f64>, load: Load }

/// Languages that write 16.7; the others write 16,7.
fn point(language: &str) -> bool {
    matches!(language.split('-').next().unwrap_or_default(), "" | "en" | "ja" | "ko" | "zh" | "th") || language == "es-419"
}

const NOTHING: &str = "—";

/// What each level says, in the order it is written.
fn parts(level: Level, numbers: &Numbers, language: &str) -> Vec<String> {
    let written = |text: String| if point(language) { text } else { text.replace('.', ",") };
    let or_nothing = |text: Option<String>| text.unwrap_or_else(|| NOTHING.to_owned());
    let mut parts = vec![or_nothing(numbers.fps.map(|fps| written(if fps < 9.95 { format!("{fps:.1}") } else { format!("{fps:.0}") }))), "FPS".to_owned()];
    if level == Level::Fps { return parts; }
    parts.push(format!("{} ms", or_nothing(numbers.fps.map(|fps| written(format!("{:.1}", 1000.0 / fps))))));
    if level == Level::Graph { return parts; }
    let percent = |name: &str, value: Option<f32>| format!("{name} {}", or_nothing(value.map(|value| format!("{value:.0}%"))));
    parts.extend([percent("CPU", numbers.load.cpu), percent("GPU", numbers.load.gpu)]);
    if level == Level::Usage { return parts; }
    let size = |bytes: u64| written(format!("{:.1}", bytes as f64 / (1u64 << 30) as f64));
    let bytes = |name: &str, used: Option<(u64, u64)>| format!("{name}{}", or_nothing(used.map(|(used, total)| format!("{} / {} GB", size(used), size(total)))));
    parts.extend([bytes("RAM  ", numbers.load.memory), bytes("VRAM ", numbers.load.video)]);
    parts
}

#[cfg(test)]
mod tests {
    use super::*;

    fn steady(fps: f64, seconds: f64) -> Frames {
        let mut frames = Frames::default();
        for index in 0..(fps * seconds) as i64 { frames.push(1_000_000_000 + (index as f64 * frequency() as f64 / fps) as i64); }
        frames
    }

    #[test]
    fn the_frame_rate_is_that_of_the_last_second_and_none_while_the_game_stands_still() {
        for fps in [24.0, 59.94, 120.0, 480.0] {
            let frames = steady(fps, 10.0);
            assert!((frames.rate(frames.last()).unwrap() - fps).abs() < 0.1, "{fps}");
            assert_eq!(frames.rate(frames.last() + 3 * frequency()), None);
        }
        assert_eq!(Frames::default().rate(5), None);
        let slow = steady(0.8, 10.0);
        assert!((slow.rate(slow.last()).unwrap() - 0.8).abs() < 0.01);
    }

    #[test]
    fn the_time_a_game_was_stopped_is_not_a_slow_frame() {
        let mut frames = steady(60.0, 3.0);
        let back = frames.last() + frequency() * 3 / 2;
        frames.close(back);
        frames.push(back);
        assert!((frames.rate(back).unwrap() - 60.0).abs() < 1.0);
        let step = GRAPH * frequency() as f64 / 60.0;
        assert!(picture::times(&frames.listed(), (back as f64 / step) as i64 - 60, step, 60).iter().all(|time| *time < 20.0));
    }

    #[test]
    fn every_level_says_what_it_says_in_playhub() {
        let load = Load { cpu: Some(34.4), gpu: Some(87.0), memory: Some((13_314_398_618, 34_359_738_368)), video: None };
        let numbers = Numbers { fps: Some(60.0), load };
        let text = |level, language| parts(level, &numbers, language).join("|");
        assert_eq!(text(Level::Fps, "it"), "60|FPS");
        assert_eq!(text(Level::Graph, "it"), "60|FPS|16,7 ms");
        assert_eq!(text(Level::Usage, "it"), "60|FPS|16,7 ms|CPU 34%|GPU 87%");
        assert_eq!(text(Level::Full, "it"), "60|FPS|16,7 ms|CPU 34%|GPU 87%|RAM  12,4 / 32,0 GB|VRAM —");
        assert!(text(Level::Full, "en").contains("16.7 ms") && text(Level::Full, "es-419").contains("12.4 /") && text(Level::Full, "es").contains("16,7"));
        assert_eq!(parts(Level::Graph, &Numbers::default(), "en"), ["—", "FPS", "— ms"]);
        assert_eq!(parts(Level::Fps, &Numbers { fps: Some(7.52), ..Numbers::default() }, "it")[0], "7,5");
    }

    #[test]
    fn the_overlay_fits_where_the_library_draws_it() {
        let load = Load { cpu: Some(100.0), gpu: Some(100.0), memory: Some((137_438_953_472, 137_438_953_472)), video: Some((34_359_738_368, 34_359_738_368)) };
        let numbers = Numbers { fps: Some(4999.0), load };
        for frame in [0, 480, 720, 1080, 1440, 2160, 4320] {
            for level in [Level::Fps, Level::Graph, Level::Usage, Level::Full] {
                let picture = picture::face(level, &parts(level, &numbers, "it"), Look { colour: WHITE, back: 255 }, frame, true).unwrap().pixels();
                assert!(crate::in_game::fits(&picture), "{level:?} {frame}");
                assert!(picture.data.iter().all(|pixel| pixel >> 24 == 255), "{level:?} {frame}");
                assert!(picture.data.iter().any(|pixel| pixel & 0xFF_FF_FF != crate::in_game::DARK), "{level:?} {frame}");
            }
        }
    }

    #[test]
    fn nothing_is_shown_until_it_is_chosen() {
        let prefs = |value: &str| serde_json::json!({ "performanceOverlay": value });
        assert_eq!((chosen(None), chosen(Some(&prefs("off"))), chosen(Some(&prefs("fps"))), chosen(Some(&prefs("graph"))), chosen(Some(&prefs("usage"))), chosen(Some(&prefs("full")))),
            (Level::Off, Level::Off, Level::Fps, Level::Graph, Level::Usage, Level::Full));
    }

    #[test]
    fn an_unknown_look_is_the_one_of_the_beginning() {
        let look = |prefs: serde_json::Value| { let look = chosen_look(Some(&prefs)); (look.colour, look.back) };
        assert_eq!(chosen_look(None), Look { colour: WHITE, back: 255 });
        assert_eq!(look(serde_json::json!({ "performanceOverlayColor": "purple", "performanceOverlayBackground": "50" })), (WHITE, 255));
        assert_eq!(look(serde_json::json!({ "performanceOverlayColor": "yellow", "performanceOverlayBackground": 0 })), (0xFF_E2_5B, 0));
        assert_eq!(look(serde_json::json!({ "performanceOverlayColor": "green", "performanceOverlayBackground": 40 })), (0x9D_FF_82, 102));
        assert_eq!((look(serde_json::json!({ "performanceOverlayBackground": -5 })).1, look(serde_json::json!({ "performanceOverlayBackground": 1e9 })).1), (0, 255));
    }
}
