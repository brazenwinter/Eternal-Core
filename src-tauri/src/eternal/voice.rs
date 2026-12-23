//! Hold Y and speak (Core 1.4.0 in Search, Jarvis since 2.2.0). Core 2.5.0 (the voice review, "Add all eight", 22 Dec)
//! rebuilds how a request is heard:
//!
//! - **Core's own ears** (voice_model.rs): once he has downloaded the model from Core's first-time card, the words are
//!   understood on this PC (Parakeet run by sherpa-onnx). Nothing is sent to Microsoft. Until then, or if the engine
//!   fails, Windows' own speech service listens exactly as in 2.4.0 (engine "windows").
//! - **Never stuck, never cut off**: the mic opens at the press, a pre-roll keeps what's said while the panel still says
//!   "One moment" (voice_capture.rs), "ready" is sent only once the mic is really open (the panel ticks then), a level
//!   from his voice goes out about 15 times a second, about 300 ms are kept after the release, and a request always
//!   ends: `voice_stop` is held on the request itself from the press, so a release before "ready" finishes it as soon
//!   as it's ready, never by a timeout. A hard cap of 30 s. The real reason goes out in "done".
//! - **The TV quiets** (duck.rs) while the mic is open.
//! - **Voice check** (`voice_check`): engine, mic, peak level, times, last reason, tries; numbers and reasons only.
//!
//! Privacy (his rule, no exceptions): what he says goes only to Core's page, in the event. No log line, file or report
//! holds his words or his audio; the log carries counts and times only ("heard 1.8 s, recognised in 0.34 s (core)").
//! The event contract with the panel is in docs/eternal/LAYOUT.md (Voice, 2.5.0).

use serde::Serialize;
use std::sync::atomic::{AtomicBool, AtomicU64, Ordering};
use std::sync::{mpsc, Arc, Condvar, Mutex};
use std::time::{Duration, Instant};
use tauri::{AppHandle, Emitter};

use super::duck;
use super::voice_capture::{self as capture, OpenFailure, Take, CAP_SECS, DIGITAL_SILENCE, TAIL_MS};
use super::voice_model as model;

pub(crate) const EVENT: &str = "core-voice";
/// The panel waits at most this long for Windows' service to start listening.
const WINDOWS_START: Duration = Duration::from_secs(8);

#[derive(Clone, Copy, Debug, PartialEq, Eq)]
pub enum Engine { Core, Windows }

impl Engine {
    pub fn as_str(self) -> &'static str { match self { Engine::Core => "core", Engine::Windows => "windows" } }
}

/// Why a request ended without words (the contract's reasons).
#[derive(Clone, Copy, Debug, PartialEq, Eq)]
pub enum Reason { Silence, NoMic, MicBlocked, Muted, Network, Engine, Cancelled }

impl Reason {
    pub fn as_str(self) -> &'static str {
        match self {
            Reason::Silence => "silence",
            Reason::NoMic => "no_mic",
            Reason::MicBlocked => "mic_blocked",
            Reason::Muted => "muted",
            Reason::Network => "network",
            Reason::Engine => "engine",
            Reason::Cancelled => "cancelled",
        }
    }
}

/// Windows' error codes when its speech service won't start, as a reason and a plain line for the panel.
pub fn windows_start_reason(code: u32) -> (Reason, &'static str) {
    match code {
        0x8004_5509 => (Reason::MicBlocked, "Online speech recognition is off in Windows Settings › Privacy › Speech"),
        0x8007_0005 => (Reason::MicBlocked, "Windows isn't letting Core use the microphone (Settings › Privacy › Microphone)"),
        0x8007_0490 | 0x8889_0004 | 0x8004_503A => (Reason::NoMic, "There's no microphone set up in Windows"),
        0x8007_2EE7 | 0x8007_2EFD | 0x8007_2EE2 | 0x8007_2F78 => (Reason::Network, "Windows' speech service couldn't be reached"),
        _ => (Reason::Engine, "Windows' speech service couldn't start"),
    }
}

/// Windows' own end of a dictation session (SpeechRecognitionResultStatus), as a reason; None: a normal end.
pub fn windows_status_reason(status: i32) -> Option<Reason> {
    match status {
        0 | 5 => None,                       // Success, UserCanceled (Core stopped it)
        4 | 7 | 8 => Some(Reason::Silence),  // AudioQualityFailure, TimeoutExceeded, PauseLimitExceeded
        9 => Some(Reason::Network),          // NetworkFailure
        10 => Some(Reason::NoMic),           // MicrophoneUnavailable
        _ => Some(Reason::Engine),           // language, grammar or unknown failures
    }
}

/// What goes to the page (the contract's event "core-voice"). `turn` numbers each request, so the page can tell a late
/// event of an earlier request from the current one.
#[derive(Serialize, Clone, Debug)]
#[serde(tag = "kind", rename_all = "camelCase")]
enum Heard {
    Preparing { mic: Option<String>, turn: u64 },
    Ready { mic: Option<String>, engine: &'static str, turn: u64 },
    Level { level: f32, turn: u64 },
    Words { text: String, turn: u64 },
    Phrase { text: String, turn: u64 },
    Done { reason: Option<&'static str>, detail: Option<String>, engine: &'static str, turn: u64 },
}

fn tell(app: &AppHandle, heard: Heard) { let _ = app.emit_to("main", EVENT, heard); }

/// One held request. Created at the press, before anything can fail, so a stop is never lost.
struct Turn {
    id: u64,
    stop: AtomicBool,
    cancel: AtomicBool,
    finished: AtomicBool,
    words_heard: AtomicBool,
    pressed: Instant,
    stop_at: Mutex<Option<Instant>>,
    wake: (Mutex<()>, Condvar),
}

impl Turn {
    fn new(id: u64) -> Self {
        Self { id, stop: AtomicBool::new(false), cancel: AtomicBool::new(false), finished: AtomicBool::new(false),
            words_heard: AtomicBool::new(false), pressed: Instant::now(), stop_at: Mutex::new(None), wake: (Mutex::new(()), Condvar::new()) }
    }
    fn stopped(&self) -> bool { self.stop.load(Ordering::SeqCst) }
    fn cancelled(&self) -> bool { self.cancel.load(Ordering::SeqCst) }
    fn request_stop(&self, cancel: bool) {
        if cancel { self.cancel.store(true, Ordering::SeqCst); }
        if !self.stop.swap(true, Ordering::SeqCst) {
            *self.stop_at.lock().unwrap_or_else(|e| e.into_inner()) = Some(Instant::now());
        }
        let _guard = self.wake.0.lock().unwrap_or_else(|e| e.into_inner());
        self.wake.1.notify_all();
    }
    /// Waits until stopped or `limit` passes; true when stopped.
    fn wait_stop(&self, limit: Duration) -> bool {
        let deadline = Instant::now() + limit;
        let mut guard = self.wake.0.lock().unwrap_or_else(|e| e.into_inner());
        while !self.stopped() {
            let now = Instant::now();
            if now >= deadline { return false; }
            guard = self.wake.1.wait_timeout(guard, deadline - now).unwrap_or_else(|e| e.into_inner()).0;
        }
        true
    }
    fn since_stop_ms(&self) -> Option<u64> {
        self.stop_at.lock().unwrap_or_else(|e| e.into_inner()).map(|at| at.elapsed().as_millis() as u64)
    }
}

static TURNS: AtomicU64 = AtomicU64::new(0);
static CURRENT: Mutex<Option<Arc<Turn>>> = Mutex::new(None);

fn current() -> Option<Arc<Turn>> { CURRENT.lock().unwrap_or_else(|e| e.into_inner()).clone() }
/// 2.5.0: a stop (or cancel, `true`) that reached Rust before its request did: the page sends `voice_stop` at once on a
/// quick release, and that sync command can overtake the async `voice_start`. The next request takes it if it is fresh.
static EARLY_STOP: Mutex<Option<(Instant, bool)>> = Mutex::new(None);
const EARLY_STOP_FRESH: Duration = Duration::from_secs(2);

fn take_early_stop(now: Instant) -> Option<bool> {
    let mut early = EARLY_STOP.lock().unwrap_or_else(|e| e.into_inner());
    match early.take() {
        Some((at, cancel)) if now.duration_since(at) <= EARLY_STOP_FRESH => Some(cancel),
        _ => None,
    }
}

fn note_early_stop(cancel: bool) {
    let mut early = EARLY_STOP.lock().unwrap_or_else(|e| e.into_inner());
    // A cancel outranks a stop asked in the same moment.
    let cancel = cancel || early.as_ref().is_some_and(|(at, was)| *was && at.elapsed() <= EARLY_STOP_FRESH);
    *early = Some((Instant::now(), cancel));
}

/// The voice check's numbers for this run (never words or audio).
#[derive(Serialize, Clone, Debug, Default)]
#[serde(rename_all = "camelCase")]
pub struct VoiceCheck {
    pub engine: &'static str,
    pub mic: Option<String>,
    pub mic_level_peak: Option<f32>,
    pub ready_ms: Option<u64>,
    pub last_finish_ms: Option<u64>,
    pub last_reason: Option<String>,
    pub tries: u32,
    pub ok_tries: u32,
    pub model_state: String,
}

struct Stats { engine: Option<Engine>, mic: Option<String>, peak: Option<f32>, ready_ms: Option<u64>, finish_ms: Option<u64>,
    reason: Option<&'static str>, tries: u32, ok: u32 }

static STATS: Mutex<Stats> = Mutex::new(Stats { engine: None, mic: None, peak: None, ready_ms: None, finish_ms: None, reason: None, tries: 0, ok: 0 });

fn stats<T>(work: impl FnOnce(&mut Stats) -> T) -> T { work(&mut STATS.lock().unwrap_or_else(|e| e.into_inner())) }

/// `voice_check` (the tour report's voice block reads it too).
pub fn check() -> VoiceCheck {
    let predicted = if cfg!(windows) { if model::usable() { "core" } else { "windows" } } else { "none" };
    stats(|s| VoiceCheck {
        engine: s.engine.map(Engine::as_str).unwrap_or(predicted),
        mic: s.mic.clone(),
        mic_level_peak: s.peak.map(|peak| (peak * 1000.0).round() / 1000.0),
        ready_ms: s.ready_ms,
        last_finish_ms: s.finish_ms,
        last_reason: s.reason.map(str::to_owned),
        tries: s.tries,
        ok_tries: s.ok,
        model_state: model::state().state.to_owned(),
    })
}

/// The log line for a finished request: how long it heard and how long recognising took, and why it ended. It is built
/// from the outcome without ever reading `text` (his words), and a test holds it to that.
pub struct Outcome<'a> {
    pub engine: Engine,
    pub heard_secs: f32,
    pub recognised_secs: Option<f32>,
    pub reason: Option<Reason>,
    pub text: &'a str,
}

pub fn outcome_line(outcome: &Outcome) -> String {
    let engine = outcome.engine.as_str();
    match (outcome.reason, outcome.recognised_secs) {
        (None, Some(took)) => format!("[core:voice] heard {:.1} s, recognised in {:.2} s ({engine})", outcome.heard_secs, took),
        (None, None) => format!("[core:voice] heard {:.1} s ({engine})", outcome.heard_secs),
        (Some(reason), _) => format!("[core:voice] heard {:.1} s, nothing to pass on: {} ({engine})", outcome.heard_secs, reason.as_str()),
    }
}

/// Ends a request once: unducks (if it's still the current one), records the check's numbers, tells the page.
fn finish(app: &AppHandle, turn: &Arc<Turn>, engine: Engine, reason: Option<Reason>, detail: Option<String>) {
    if turn.finished.swap(true, Ordering::SeqCst) { return; }
    release_duck(turn);
    let finish_ms = turn.since_stop_ms();
    stats(|s| {
        s.engine = Some(engine);
        s.reason = reason.map(Reason::as_str);
        if finish_ms.is_some() { s.finish_ms = finish_ms; }
        if reason.is_none() { s.ok += 1; }
    });
    tell(app, Heard::Done { reason: reason.map(Reason::as_str), detail, engine: engine.as_str(), turn: turn.id });
    let mut current = CURRENT.lock().unwrap_or_else(|e| e.into_inner());
    if current.as_ref().is_some_and(|now| now.id == turn.id) { *current = None; }
}

/// The TV comes back when this request's mic closes, unless a newer request is listening.
fn release_duck(turn: &Turn) {
    let current = CURRENT.lock().unwrap_or_else(|e| e.into_inner());
    if current.as_ref().is_none_or(|now| now.id == turn.id) { duck::unduck("listening"); }
}

enum Started { Ready, Ended(Option<String>) }

/// Starts listening (`source`: "y", "view" or "search", for the log). Returns once the mic is really open, or with the
/// plain reason it can't listen; everything after that arrives as events.
pub(crate) fn start(app: &AppHandle, source: &str) -> Result<(), String> {
    if let Some(earlier) = CURRENT.lock().unwrap_or_else(|e| e.into_inner()).take() { earlier.request_stop(true); }
    let id = TURNS.fetch_add(1, Ordering::SeqCst) + 1;
    let turn = Arc::new(Turn::new(id));
    *CURRENT.lock().unwrap_or_else(|e| e.into_inner()) = Some(turn.clone());
    if let Some(cancel) = take_early_stop(Instant::now()) {
        crate::log::info(&format!("[core:voice] the button was let go before listening began: {}", if cancel { "cancelled" } else { "stopping once the mic is open" }));
        turn.request_stop(cancel);
    }
    stats(|s| { s.tries += 1; s.peak = None; s.ready_ms = None; });
    let source: String = source.chars().filter(|c| c.is_ascii_alphabetic()).take(8).collect();
    let engine = if model::usable() { Engine::Core } else { Engine::Windows };
    let mic = super::mic::status();
    // 2.5.0: Core's mute covers every mic (mic.rs keeps an atomic copy), not only the default device's own mute.
    if super::mic::is_muted() || mic.muted {
        crate::log::info(&format!("[core:voice] held {source} while muted: the mic stays closed"));
        finish(app, &turn, engine, Some(Reason::Muted), Some("Your mic is muted".into()));
        return Err("Your mic is muted".into());
    }
    let guess = mic.device;
    crate::log::info(&format!("[core:voice] listening ({source}, {} engine)", engine.as_str()));
    tell(app, Heard::Preparing { mic: guess.clone(), turn: id });
    duck::duck("listening");
    let (started_tx, started_rx) = mpsc::channel::<Started>();
    let worker_app = app.clone();
    let worker = turn.clone();
    let spawned = std::thread::Builder::new().name("core-voice".into()).spawn(move || match engine {
        Engine::Core => run_core(&worker_app, &worker, guess, started_tx),
        Engine::Windows => run_windows(&worker_app, &worker, guess, started_tx),
    });
    if spawned.is_err() {
        finish(app, &turn, engine, Some(Reason::Engine), Some("Voice isn't available".into()));
        return Err("Voice isn't available".into());
    }
    match started_rx.recv_timeout(Duration::from_secs(10)) {
        Ok(Started::Ended(Some(detail))) => Err(detail),
        _ => Ok(()),
    }
}

/// Stops listening; what was heard is recognised and arrives, then "done". Works in every state, before "ready" too.
pub(crate) fn stop() {
    match current() { Some(turn) => turn.request_stop(false), None => note_early_stop(false) }
}

/// Stops listening and throws the words away.
pub(crate) fn cancel() {
    match current() { Some(turn) => turn.request_stop(true), None => note_early_stop(true) }
}

fn open_detail(failure: OpenFailure, mic: Option<&str>) -> (Reason, String) {
    match failure {
        OpenFailure::Blocked => (Reason::MicBlocked, "Windows isn't letting Core use the microphone (Settings › Privacy › Microphone)".into()),
        OpenFailure::NoMic => (Reason::NoMic, match mic {
            Some(name) => format!("{name} isn't available to listen with"),
            None => "There's no microphone set up in Windows".into(),
        }),
        OpenFailure::Other => (Reason::Engine, "The microphone wouldn't open".into()),
    }
}

fn not_sending(name: Option<&str>) -> String { format!("{} is connected but not sending sound", name.unwrap_or("The mic")) }

/// Core's own ears: record while held (with the pre-roll), recognise on release.
fn run_core(app: &AppHandle, turn: &Arc<Turn>, guess: Option<String>, started: mpsc::Sender<Started>) {
    let _com = capture::platform::Com::join();
    model::warm_up();
    let mut mic = match capture::platform::open() {
        Ok(mic) => mic,
        Err(failure) => {
            let (reason, detail) = open_detail(failure.reason, guess.as_deref());
            crate::log::warn(&format!("[core:voice] the mic didn't open (0x{:08X}): {}", failure.code, reason.as_str()));
            let _ = started.send(Started::Ended(Some(detail.clone())));
            finish(app, turn, Engine::Core, Some(reason), Some(detail));
            return;
        }
    };
    let name = mic.name.clone().or(guess);
    let mut take = Take::new(CAP_SECS);
    let mut meter = capture::Meter::default();
    let mut chunk = Vec::with_capacity(4096);
    // Whatever the mic has already delivered is kept: "ready" comes with the pre-roll in hand.
    let _ = mic.read(&mut chunk);
    take.push(&chunk);
    chunk.clear();
    take.mark_ready();
    let ready_ms = turn.pressed.elapsed().as_millis() as u64;
    stats(|s| { s.ready_ms = Some(ready_ms); s.mic = name.clone(); });
    tell(app, Heard::Ready { mic: name.clone(), engine: Engine::Core.as_str(), turn: turn.id });
    let _ = started.send(Started::Ready);
    crate::log::info(&format!("[core:voice] the mic is open in {ready_ms} ms{}",
        if mic.converted_by_windows() { "" } else { " (Core converts its format)" }));
    let mut stop_seen: Option<Instant> = None;
    let mut lost = false;
    let mut capped = false;
    loop {
        if mic.read(&mut chunk).is_err() { lost = true; }
        for level in meter.push(&chunk) { tell(app, Heard::Level { level, turn: turn.id }); }
        take.push(&chunk);
        for sample in chunk.iter_mut() { *sample = 0.0; }
        chunk.clear();
        if lost || turn.cancelled() { break; }
        if stop_seen.is_none() && turn.stopped() { stop_seen = Some(Instant::now()); }
        if stop_seen.is_some_and(|at| at.elapsed() >= Duration::from_millis(TAIL_MS)) { break; }
        if take.full() { capped = true; break; }
        std::thread::sleep(Duration::from_millis(15));
    }
    drop(mic);
    release_duck(turn);
    if capped { crate::log::info("[core:voice] held for 30 s: stopped at the cap"); }
    stats(|s| s.peak = Some(take.peak()));
    if turn.cancelled() {
        take.wipe();
        finish(app, turn, Engine::Core, Some(Reason::Cancelled), None);
        return;
    }
    let heard = take.secs();
    if lost && take.peak() < DIGITAL_SILENCE {
        take.wipe();
        finish(app, turn, Engine::Core, Some(Reason::NoMic), Some(format!("{} stopped sending sound", name.as_deref().unwrap_or("The mic"))));
        return;
    }
    if take.peak() < DIGITAL_SILENCE {
        take.wipe();
        crate::log::info(&outcome_line(&Outcome { engine: Engine::Core, heard_secs: heard, recognised_secs: None, reason: Some(Reason::Silence), text: "" }));
        finish(app, turn, Engine::Core, Some(Reason::Silence), Some(not_sending(name.as_deref())));
        return;
    }
    let mut samples = take.into_samples();
    capture::normalise(&mut samples);
    let began = Instant::now();
    let result = model::recognise(&samples);
    for sample in samples.iter_mut() { *sample = 0.0; }
    drop(samples);
    let took = began.elapsed().as_secs_f32();
    match result {
        Ok(text) if text.is_empty() => {
            crate::log::info(&outcome_line(&Outcome { engine: Engine::Core, heard_secs: heard, recognised_secs: Some(took), reason: Some(Reason::Silence), text: "" }));
            finish(app, turn, Engine::Core, Some(Reason::Silence), Some("I heard sound, but no words I could make out".into()));
        }
        Ok(text) => {
            crate::log::info(&outcome_line(&Outcome { engine: Engine::Core, heard_secs: heard, recognised_secs: Some(took), reason: None, text: &text }));
            tell(app, Heard::Phrase { text, turn: turn.id });
            finish(app, turn, Engine::Core, None, None);
        }
        Err(error) => {
            // The engine's own message is technical and never holds his words; Windows' service takes the next requests.
            crate::log::warn(&format!("[core:voice] Core's ears failed: {error}; Windows' service listens until Core restarts"));
            model::mark_broken();
            finish(app, turn, Engine::Core, Some(Reason::Engine), Some("Core's listening hit a problem; Windows' service will listen next time".into()));
        }
    }
}

/// What Windows' service tells the meter loop.
enum Win { Ready, Failed(Reason, String), Finished(Option<Reason>) }

/// Windows' own speech service (as in 2.4.0), with the mic metered alongside for the level and the silence check.
fn run_windows(app: &AppHandle, turn: &Arc<Turn>, guess: Option<String>, started: mpsc::Sender<Started>) {
    let _com = capture::platform::Com::join();
    let (win_tx, win_rx) = mpsc::channel::<Win>();
    let service_app = app.clone();
    let service_turn = turn.clone();
    if std::thread::Builder::new().name("core-voice-windows".into()).spawn(move || windows_service(&service_app, &service_turn, win_tx)).is_err() {
        let _ = started.send(Started::Ended(Some("Voice isn't available".into())));
        finish(app, turn, Engine::Windows, Some(Reason::Engine), Some("Voice isn't available".into()));
        return;
    }
    // The meter: the same default mic, opened in shared mode beside Windows' own capture. Samples are measured and
    // dropped at once; nothing is kept.
    let mut meter_mic = capture::platform::open().ok();
    let metered = meter_mic.is_some();
    let name = meter_mic.as_ref().and_then(|mic| mic.name.clone()).or(guess);
    let mut meter = capture::Meter::default();
    let mut peak = 0.0f32;
    let mut chunk = Vec::with_capacity(4096);
    let mut ready = false;
    let outcome = loop {
        match win_rx.recv_timeout(Duration::from_millis(15)) {
            Ok(Win::Ready) => {
                ready = true;
                let ready_ms = turn.pressed.elapsed().as_millis() as u64;
                stats(|s| { s.ready_ms = Some(ready_ms); s.mic = name.clone(); });
                tell(app, Heard::Ready { mic: name.clone(), engine: Engine::Windows.as_str(), turn: turn.id });
                let _ = started.send(Started::Ready);
                crate::log::info(&format!("[core:voice] Windows is listening after {ready_ms} ms"));
            }
            Ok(Win::Failed(reason, detail)) => {
                let _ = started.send(Started::Ended(Some(detail.clone())));
                finish(app, turn, Engine::Windows, Some(reason), Some(detail));
                return;
            }
            Ok(Win::Finished(reason)) => break reason,
            Err(mpsc::RecvTimeoutError::Disconnected) => break Some(Reason::Engine),
            Err(mpsc::RecvTimeoutError::Timeout) => {}
        }
        if !ready && turn.pressed.elapsed() > WINDOWS_START {
            // Windows' service may still start later: it finds the stop there and ends quietly.
            turn.request_stop(true);
            crate::log::warn("[core:jarvis] voice: Windows didn't start listening within 8 s");
            let detail = "Windows didn't start listening within 8 seconds".to_owned();
            let _ = started.send(Started::Ended(Some(detail.clone())));
            finish(app, turn, Engine::Windows, Some(Reason::Engine), Some(detail));
            return;
        }
        if let Some(mic) = meter_mic.as_mut() {
            if mic.read(&mut chunk).is_err() { meter_mic = None; }
            peak = chunk.iter().fold(peak, |peak, sample| peak.max(sample.abs()));
            if ready { for level in meter.push(&chunk) { tell(app, Heard::Level { level, turn: turn.id }); } }
            for sample in chunk.iter_mut() { *sample = 0.0; }
            chunk.clear();
        }
    };
    drop(meter_mic);
    if metered { stats(|s| s.peak = Some(peak)); }
    if turn.cancelled() { finish(app, turn, Engine::Windows, Some(Reason::Cancelled), None); return; }
    let words = turn.words_heard.load(Ordering::SeqCst);
    let silent_mic = metered && peak < DIGITAL_SILENCE;
    let (reason, detail) = match outcome {
        None if words => (None, None),
        None | Some(Reason::Silence) if silent_mic => (Some(Reason::Silence), Some(not_sending(name.as_deref()))),
        None | Some(Reason::Silence) => (Some(Reason::Silence), None),
        Some(Reason::Network) => (Some(Reason::Network), Some("Windows' speech service couldn't be reached".to_owned())),
        Some(Reason::NoMic) => (Some(Reason::NoMic), Some(format!("{} stopped sending sound", name.as_deref().unwrap_or("The mic")))),
        Some(other) => (Some(other), Some("Windows' speech service stopped listening".to_owned())),
    };
    crate::log::info(&outcome_line(&Outcome { engine: Engine::Windows, heard_secs: turn.pressed.elapsed().as_secs_f32(), recognised_secs: None, reason, text: "" }));
    finish(app, turn, Engine::Windows, reason, detail);
}

#[cfg(windows)]
fn windows_service(app: &AppHandle, turn: &Arc<Turn>, out: mpsc::Sender<Win>) {
    use windows::{
        Foundation::TypedEventHandler,
        Media::SpeechRecognition::{SpeechContinuousRecognitionCompletedEventArgs, SpeechContinuousRecognitionResultGeneratedEventArgs,
            SpeechContinuousRecognitionSession, SpeechRecognitionHypothesisGeneratedEventArgs, SpeechRecognitionResultStatus, SpeechRecognizer},
        Win32::System::WinRT::{RoInitialize, RO_INIT_MULTITHREADED},
    };
    unsafe { let _ = RoInitialize(RO_INIT_MULTITHREADED); }
    let why = |error: windows::core::Error| -> (Reason, String) {
        let code = error.code().0 as u32;
        let (reason, line) = windows_start_reason(code);
        crate::log::warn(&format!("[core:jarvis] voice: Windows couldn't listen (code 0x{code:08X}): {}", reason.as_str()));
        (reason, line.to_owned())
    };
    let (status_tx, status_rx) = mpsc::channel::<i32>();
    let started = (|| -> Result<(SpeechRecognizer, SpeechContinuousRecognitionSession), (Reason, String)> {
        let recognizer = SpeechRecognizer::new().map_err(why)?;
        // No constraints: Windows' dictation grammar, any words.
        let compiled = recognizer.CompileConstraintsAsync().and_then(|op| op.join()).map_err(why)?;
        if compiled.Status().map_err(why)? != SpeechRecognitionResultStatus::Success {
            return Err((Reason::Engine, "Windows couldn't prepare its dictation (is a speech language installed?)".into()));
        }
        let words = app.clone();
        let id = turn.id;
        recognizer.HypothesisGenerated(&TypedEventHandler::<SpeechRecognizer, SpeechRecognitionHypothesisGeneratedEventArgs>::new(move |_, args| {
            if let Some(text) = args.as_ref().and_then(|args| args.Hypothesis().ok()).and_then(|hypothesis| hypothesis.Text().ok()) {
                tell(&words, Heard::Words { text: text.to_string(), turn: id });
            }
            Ok(())
        })).map_err(why)?;
        let session = recognizer.ContinuousRecognitionSession().map_err(why)?;
        let phrases = app.clone();
        let heard = turn.clone();
        session.ResultGenerated(&TypedEventHandler::<SpeechContinuousRecognitionSession, SpeechContinuousRecognitionResultGeneratedEventArgs>::new(move |_, args| {
            if let Some(text) = args.as_ref().and_then(|args| args.Result().ok()).and_then(|result| result.Text().ok()) {
                if !text.is_empty() && !heard.cancelled() {
                    heard.words_heard.store(true, Ordering::SeqCst);
                    tell(&phrases, Heard::Phrase { text: text.to_string(), turn: heard.id });
                }
            }
            Ok(())
        })).map_err(why)?;
        session.Completed(&TypedEventHandler::<SpeechContinuousRecognitionSession, SpeechContinuousRecognitionCompletedEventArgs>::new(move |_, args| {
            if let Some(status) = args.as_ref().and_then(|args| args.Status().ok()) { let _ = status_tx.send(status.0); }
            Ok(())
        })).map_err(why)?;
        session.StartAsync().and_then(|op| op.join()).map_err(why)?;
        Ok((recognizer, session))
    })();
    let (recognizer, session) = match started {
        Ok(started) => started,
        Err((reason, detail)) => { let _ = out.send(Win::Failed(reason, detail)); return; }
    };
    let _ = out.send(Win::Ready);
    // A release before "ready" was held on the turn: it ends at once. Otherwise up to the 30 s cap.
    if !turn.wait_stop(Duration::from_secs_f32(CAP_SECS)) { crate::log::info("[core:voice] held for 30 s: stopped at the cap"); }
    if turn.cancelled() {
        let _ = session.CancelAsync().and_then(|op| op.join());
    } else {
        std::thread::sleep(Duration::from_millis(TAIL_MS)); // the last word
        let _ = session.StopAsync().and_then(|op| op.join());
    }
    let status = status_rx.recv_timeout(Duration::from_millis(1500)).ok();
    drop(session);
    drop(recognizer);
    let _ = out.send(Win::Finished(status.and_then(windows_status_reason)));
}

#[cfg(not(windows))]
fn windows_service(_: &AppHandle, _: &Arc<Turn>, out: mpsc::Sender<Win>) {
    let _ = out.send(Win::Failed(Reason::Engine, "Voice needs Windows".into()));
}

// ---- Commands on the eternal plugin (the contract) ----

#[tauri::command]
pub fn voice_cancel() { cancel(); }

#[tauri::command]
pub fn voice_model_state() -> model::ModelState { model::state() }

/// Only ever called from his press of Download on Core's first-time card.
#[tauri::command]
pub fn voice_model_download() -> Result<(), String> { model::download() }

#[tauri::command]
pub fn voice_model_cancel() { model::cancel(); }

#[tauri::command]
pub async fn voice_check() -> VoiceCheck { tauri::async_runtime::spawn_blocking(check).await.unwrap_or_default() }

/// The page's "speaking" (Jarvis answering): other apps stay low while he speaks.
#[tauri::command]
pub fn voice_duck(on: bool) { if on { duck::duck("speaking"); } else { duck::unduck("speaking"); } }

/// At start: where the engine's DLLs are, and levels a previous run left lowered.
pub fn init(app: &AppHandle) {
    use tauri::Manager;
    model::init(app.path().resource_dir().ok());
    duck::recover();
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn an_early_stop_is_taken_only_while_fresh() {
        note_early_stop(false);
        assert_eq!(take_early_stop(Instant::now()), Some(false));
        assert_eq!(take_early_stop(Instant::now()), None, "taken once");
        note_early_stop(true);
        note_early_stop(false);
        assert_eq!(take_early_stop(Instant::now()), Some(true), "a cancel outranks a stop in the same moment");
        note_early_stop(false);
        assert_eq!(take_early_stop(Instant::now() + Duration::from_secs(3)), None, "stale after 2 s");
    }

    #[test]
    fn a_stop_before_ready_is_never_lost() {
        let turn = Turn::new(1);
        turn.request_stop(false); // released while the mic was still opening
        // The engine reaches "ready" afterwards and finds the stop already there: no wait for any timeout.
        let began = Instant::now();
        assert!(turn.wait_stop(Duration::from_secs(30)));
        assert!(began.elapsed() < Duration::from_millis(50));
        assert!(!turn.cancelled());
        assert!(turn.since_stop_ms().is_some());
    }

    #[test]
    fn a_stop_from_another_thread_wakes_the_wait() {
        let turn = Arc::new(Turn::new(2));
        let stopper = turn.clone();
        let handle = std::thread::spawn(move || { std::thread::sleep(Duration::from_millis(30)); stopper.request_stop(true); });
        assert!(turn.wait_stop(Duration::from_secs(5)));
        assert!(turn.cancelled());
        handle.join().unwrap();
    }

    #[test]
    fn the_wait_ends_at_its_limit() {
        let turn = Turn::new(3);
        assert!(!turn.wait_stop(Duration::from_millis(20)), "the 30 s cap works the same way, only longer");
    }

    #[test]
    fn the_cap_is_thirty_seconds() {
        assert_eq!(CAP_SECS, 30.0);
        let mut take = Take::new(CAP_SECS);
        take.push(&vec![0.01; (30 * capture::RATE) as usize]);
        assert!(take.full());
    }

    #[test]
    fn windows_reasons_map_from_its_codes() {
        assert_eq!(windows_start_reason(0x8004_5509).0, Reason::MicBlocked);
        assert_eq!(windows_start_reason(0x8007_0005).0, Reason::MicBlocked);
        assert_eq!(windows_start_reason(0x8007_0490).0, Reason::NoMic);
        assert_eq!(windows_start_reason(0x8007_2EE7).0, Reason::Network);
        assert_eq!(windows_start_reason(0x8000_FFFF).0, Reason::Engine);
        assert_eq!(windows_status_reason(0), None);
        assert_eq!(windows_status_reason(5), None);
        assert_eq!(windows_status_reason(9), Some(Reason::Network));
        assert_eq!(windows_status_reason(10), Some(Reason::NoMic));
        assert_eq!(windows_status_reason(7), Some(Reason::Silence));
        assert_eq!(windows_status_reason(1), Some(Reason::Engine));
    }

    #[test]
    fn no_log_line_holds_his_words() {
        let words = "open persona three reload";
        for (reason, took) in [(None, Some(0.34)), (None, None), (Some(Reason::Silence), Some(0.2)), (Some(Reason::Engine), None)] {
            let line = outcome_line(&Outcome { engine: Engine::Core, heard_secs: 1.8, recognised_secs: took, reason, text: words });
            assert!(!line.contains(words) && !line.contains("persona"), "{line}");
            assert!(line.starts_with("[core:voice] heard 1.8 s"));
        }
        assert_eq!(outcome_line(&Outcome { engine: Engine::Core, heard_secs: 1.8, recognised_secs: Some(0.34), reason: None, text: words }),
            "[core:voice] heard 1.8 s, recognised in 0.34 s (core)");
    }

    #[test]
    fn events_follow_the_contract() {
        let done = serde_json::to_value(Heard::Done { reason: Some("no_mic"), detail: Some("x".into()), engine: "core", turn: 4 }).unwrap();
        assert_eq!(done["kind"], "done");
        assert_eq!(done["reason"], "no_mic");
        assert_eq!(done["engine"], "core");
        let ready = serde_json::to_value(Heard::Ready { mic: Some("DualSense".into()), engine: "windows", turn: 1 }).unwrap();
        assert_eq!(ready["kind"], "ready");
        let level = serde_json::to_value(Heard::Level { level: 0.5, turn: 1 }).unwrap();
        assert_eq!(level["kind"], "level");
        let preparing = serde_json::to_value(Heard::Preparing { mic: None, turn: 1 }).unwrap();
        assert_eq!(preparing["kind"], "preparing");
        assert!(preparing["mic"].is_null());
        let words = serde_json::to_value(Heard::Words { text: "a".into(), turn: 1 }).unwrap();
        assert_eq!(words["kind"], "words");
        let phrase = serde_json::to_value(Heard::Phrase { text: "a".into(), turn: 1 }).unwrap();
        assert_eq!(phrase["kind"], "phrase");
    }

    #[test]
    fn the_voice_check_has_numbers_and_reasons_only() {
        let value = serde_json::to_value(VoiceCheck::default()).unwrap();
        let keys: Vec<&String> = value.as_object().unwrap().keys().collect();
        for key in ["engine", "mic", "micLevelPeak", "readyMs", "lastFinishMs", "lastReason", "tries", "okTries", "modelState"] {
            assert!(keys.iter().any(|k| *k == key), "{key}");
        }
        assert!(!keys.iter().any(|k| k.contains("text") || k.contains("word") || k.contains("audio")));
    }
}
