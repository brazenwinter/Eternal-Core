//! Core 3.2.0 (board M32Mics, signed off 24 Dec): which mic Jarvis listens on, as one order.
//!
//! The clip-on (DJI Mic 3's receiver) while it sends sound, then the DualSense on its USB cable, then the usual mic (whatever
//! Windows has as its default). A mic he picks by hand on Settings › Audio › Microphones ("Always use this one") wins over
//! the order, even when another is ready. He can move mics in the order (hold A on a row). A clip-on whose transmitter is
//! switched off still shows up in Windows, so its receiver is listened to for a moment every few seconds: no sound at all
//! (digital silence) twice in a row and it's skipped; sound again and it's back. Those moments are measured and dropped,
//! never kept, and only while a clip-on's receiver is plugged in.
//!
//! The decisions are pure (`rules`, tested); mic.rs looks at Windows' devices and makes the choice the default recording
//! device, as it did for the DualSense since 2.5.0. Log: `[core:mic]` (device names only).

use std::sync::Mutex;
use std::time::{Duration, Instant};

pub mod rules {
    use serde::Serialize;

    #[derive(Clone, Copy, Debug, PartialEq, Eq, Serialize)]
    #[serde(rename_all = "camelCase")]
    pub enum Kind { Dji, Dualsense, Other }

    /// What a recording device is: DJI's receiver by its name, the DualSense as mic.rs found it (its USB ids).
    pub fn kind_of(name: &str, is_pad: bool) -> Kind {
        if is_pad { return Kind::Dualsense; }
        let lower = name.to_ascii_lowercase();
        if lower.contains("dji") { Kind::Dji } else { Kind::Other }
    }

    #[derive(Clone, Debug, PartialEq)]
    pub struct Candidate { pub id: String, pub kind: Kind, pub silent: bool }

    /// His order when he hasn't moved anything: the clip-on, then the DualSense. Every other mic follows as Windows lists it.
    pub const DEFAULT_ORDER: [&str; 2] = ["dji", "dualsense"];

    /// An order entry: "dji", "dualsense", or "id:<Windows device id>" for a mic he moved up himself.
    fn matches(entry: &str, candidate: &Candidate) -> bool {
        match entry {
            "dji" => candidate.kind == Kind::Dji,
            "dualsense" => candidate.kind == Kind::Dualsense,
            other => other.strip_prefix("id:").is_some_and(|id| id.eq_ignore_ascii_case(&candidate.id)),
        }
    }

    /// The mics in his order: those an entry names first, by the entry's place; the rest after, as Windows lists them.
    /// The flag says whether an entry named it (an unnamed mic is "the usual one": Core leaves Windows' choice alone).
    pub fn ranked<'a>(candidates: &'a [Candidate], order: &[String]) -> Vec<(&'a Candidate, bool)> {
        let order: Vec<String> = if order.is_empty() { DEFAULT_ORDER.iter().map(|entry| entry.to_string()).collect() } else { order.to_vec() };
        let mut out: Vec<(&Candidate, bool)> = Vec::new();
        for entry in &order {
            for candidate in candidates.iter().filter(|candidate| matches(entry, candidate)) {
                if !out.iter().any(|(known, _)| known.id == candidate.id) { out.push((candidate, true)); }
            }
        }
        for candidate in candidates {
            if !out.iter().any(|(known, _)| known.id == candidate.id) { out.push((candidate, false)); }
        }
        out
    }

    /// The mic Core makes the default, or None to leave Windows' own (the usual mic). His hand-picked mic wins whenever it's
    /// there; otherwise the first named mic that's ready (a clip-on only while it sends sound), when `auto` is on.
    pub fn preferred(candidates: &[Candidate], order: &[String], picked: Option<&str>, auto: bool) -> Option<String> {
        if let Some(picked) = picked {
            if let Some(found) = candidates.iter().find(|candidate| candidate.id.eq_ignore_ascii_case(picked)) { return Some(found.id.clone()); }
        }
        if !auto { return None; }
        ranked(candidates, order).into_iter().find(|(candidate, _)| !candidate.silent).filter(|(_, named)| *named).map(|(candidate, _)| candidate.id.clone())
    }

    /// Quiet looks in a row before a clip-on counts as switched off: two (about 4 to 8 seconds).
    pub const QUIET_LOOKS: u32 = 2;

    /// One look at a clip-on: its loudest sample in the moment Core listened. Returns the new count of quiet looks and whether
    /// it counts as switched off now.
    pub fn silence_step(quiet: u32, peak: Option<f32>) -> (u32, bool) {
        match peak {
            // It didn't open: no news, nothing changes.
            None => (quiet, quiet >= QUIET_LOOKS),
            Some(peak) if peak < super::super::voice_capture::DIGITAL_SILENCE => { let quiet = quiet.saturating_add(1); (quiet, quiet >= QUIET_LOOKS) }
            Some(_) => (0, false),
        }
    }

    /// Moves `id`'s entry one place up or down in the order shown on the page (`shown`: the order entries of the mics on the
    /// page, top first). Returns the new order to keep.
    pub fn moved(shown: &[String], index: usize, up: bool) -> Vec<String> {
        let mut out = shown.to_vec();
        if index >= out.len() { return out; }
        let to = if up { index.checked_sub(1) } else { (index + 1 < out.len()).then_some(index + 1) };
        if let Some(to) = to { out.swap(index, to); }
        out
    }
}

use rules::{Candidate, Kind};

struct State {
    order: Vec<String>,
    picked: Option<String>,
    /// Quiet looks in a row, per clip-on.
    quiet: Vec<(String, u32)>,
    last_probe: Option<Instant>,
}

static STATE: Mutex<State> = Mutex::new(State { order: Vec::new(), picked: None, quiet: Vec::new(), last_probe: None });

fn with<T>(work: impl FnOnce(&mut State) -> T) -> T { work(&mut STATE.lock().unwrap_or_else(|e| e.into_inner())) }

/// The page's choices (Settings › Audio › Microphones): his order and his hand-picked mic.
pub fn set(order: Vec<String>, picked: Option<String>) {
    let order: Vec<String> = order.into_iter().filter(|entry| entry.len() <= 1100 && (entry == "dji" || entry == "dualsense" || entry.starts_with("id:"))).take(16).collect();
    let picked = picked.filter(|id| !id.is_empty() && id.len() <= 1024);
    let changed = with(|state| {
        let changed = state.order != order || state.picked != picked;
        if state.picked != picked && picked.is_some() { PICK_CHANGED.store(true, std::sync::atomic::Ordering::Release); }
        state.order = order;
        state.picked = picked;
        changed
    });
    if changed { crate::log::info("[core:mic] the order or the hand-picked mic changed on the Microphones page"); }
}

/// Core 3.4.0: a new hand-picked mic since the last look (read once).
static PICK_CHANGED: std::sync::atomic::AtomicBool = std::sync::atomic::AtomicBool::new(false);
pub fn pick_changed() -> bool { PICK_CHANGED.swap(false, std::sync::atomic::Ordering::AcqRel) }

pub fn order() -> Vec<String> { with(|state| state.order.clone()) }
pub fn picked() -> Option<String> { with(|state| state.picked.clone()) }

/// Whether a clip-on counts as switched off right now.
pub fn is_silent(id: &str) -> bool {
    with(|state| state.quiet.iter().any(|(known, quiet)| known.eq_ignore_ascii_case(id) && *quiet >= rules::QUIET_LOOKS))
}

/// The candidates as mic.rs sees them: (id, name, is the DualSense).
pub fn candidates(devices: &[(String, String, bool)]) -> Vec<Candidate> {
    devices.iter().map(|(id, name, pad)| {
        let kind = rules::kind_of(name, *pad);
        Candidate { id: id.clone(), kind, silent: kind == Kind::Dji && is_silent(id) }
    }).collect()
}

/// The mic to make the default (or None for Windows' own), and whether it's his own pick.
pub fn choose(devices: &[(String, String, bool)], auto: bool) -> (Option<String>, bool) {
    let list = candidates(devices);
    let (order, picked) = with(|state| (state.order.clone(), state.picked.clone()));
    let pick_present = picked.as_deref().is_some_and(|id| list.iter().any(|candidate| candidate.id.eq_ignore_ascii_case(id)));
    (rules::preferred(&list, &order, picked.as_deref(), auto), pick_present)
}

/// How often a clip-on's receiver is listened to, and for how long.
const PROBE_EVERY: Duration = Duration::from_secs(4);
const PROBE_FOR: Duration = Duration::from_millis(400);

/// Listens to each clip-on receiver for a moment (every 4 s, only while one is plugged in) and keeps its quiet count. Runs on
/// mic.rs's own thread. Returns the clip-ons whose state changed: (name, now switched off).
pub fn probe(devices: &[(String, String, bool)], muted: bool) -> Vec<(String, bool)> {
    // Core 3.4.0: muted mics send all-zero samples; the quiet counts wait until the mute is off.
    if muted { return Vec::new(); }
    let clip_ons: Vec<&(String, String, bool)> = devices.iter().filter(|(_, name, pad)| rules::kind_of(name, *pad) == Kind::Dji).collect();
    if clip_ons.is_empty() {
        with(|state| state.quiet.clear());
        return Vec::new();
    }
    let due = with(|state| {
        let due = state.last_probe.is_none_or(|at| at.elapsed() >= PROBE_EVERY);
        if due { state.last_probe = Some(Instant::now()); }
        due
    });
    if !due { return Vec::new(); }
    let mut changed = Vec::new();
    for (id, name, _) in clip_ons {
        let peak = peak_of(id);
        let was = is_silent(id);
        let now = with(|state| {
            let index = state.quiet.iter().position(|(known, _)| known == id).unwrap_or_else(|| { state.quiet.push((id.clone(), 0)); state.quiet.len() - 1 });
            let (quiet, silent) = rules::silence_step(state.quiet[index].1, peak);
            state.quiet[index].1 = quiet;
            silent
        });
        if now != was {
            crate::log::info(&format!("[core:mic] {name}: {}", if now { "no sound at all for a few seconds (transmitter off?): skipped" } else { "sending sound again: back in the order" }));
            changed.push((name.clone(), now));
        }
    }
    let present: Vec<&String> = devices.iter().map(|(id, _, _)| id).collect();
    with(|state| state.quiet.retain(|(id, _)| present.contains(&id)));
    changed
}

/// The loudest sample from a device over a moment, measured and dropped. None when it wouldn't open.
fn peak_of(id: &str) -> Option<f32> {
    use super::voice_capture::platform;
    let mut mic = platform::open_on(Some(id)).ok()?;
    let began = Instant::now();
    let mut chunk = Vec::with_capacity(2048);
    let mut peak = 0.0f32;
    while began.elapsed() < PROBE_FOR {
        if mic.read(&mut chunk).is_err() { return None; }
        peak = chunk.iter().fold(peak, |peak, sample| peak.max(sample.abs()));
        for sample in chunk.iter_mut() { *sample = 0.0; }
        chunk.clear();
        std::thread::sleep(Duration::from_millis(20));
    }
    Some(peak)
}

#[cfg(test)]
mod tests {
    use super::rules::*;

    fn c(id: &str, kind: Kind, silent: bool) -> Candidate { Candidate { id: id.into(), kind, silent } }
    fn order(list: &[&str]) -> Vec<String> { list.iter().map(|entry| entry.to_string()).collect() }

    #[test]
    fn what_each_mic_is() {
        assert_eq!(kind_of("DJI MIC 3", false), Kind::Dji);
        assert_eq!(kind_of("Microphone (DJI Mic 3 RX)", false), Kind::Dji);
        assert_eq!(kind_of("Headset Microphone (Wireless Controller)", true), Kind::Dualsense);
        assert_eq!(kind_of("Microphone (USB Audio Device)", false), Kind::Other);
    }

    #[test]
    fn the_clip_on_first_while_it_sends_sound() {
        let mics = [c("desk", Kind::Other, false), c("ds", Kind::Dualsense, false), c("dji", Kind::Dji, false)];
        assert_eq!(preferred(&mics, &[], None, true).as_deref(), Some("dji"));
        let off = [c("desk", Kind::Other, false), c("ds", Kind::Dualsense, false), c("dji", Kind::Dji, true)];
        assert_eq!(preferred(&off, &[], None, true).as_deref(), Some("ds"), "switched off: the next one steps in");
    }

    #[test]
    fn the_usual_mic_is_windows_own_choice() {
        let mics = [c("desk", Kind::Other, false), c("laptop", Kind::Other, false)];
        assert_eq!(preferred(&mics, &[], None, true), None, "nothing named: Core leaves Windows' default alone");
        let off = [c("desk", Kind::Other, false), c("dji", Kind::Dji, true)];
        assert_eq!(preferred(&off, &[], None, true), None);
    }

    #[test]
    fn his_pick_always_wins() {
        let mics = [c("desk", Kind::Other, false), c("ds", Kind::Dualsense, false), c("dji", Kind::Dji, false)];
        assert_eq!(preferred(&mics, &[], Some("DESK"), true).as_deref(), Some("desk"));
        assert_eq!(preferred(&mics, &[], Some("desk"), false).as_deref(), Some("desk"), "even with the order off");
        // A pick that isn't plugged in: the order again.
        assert_eq!(preferred(&mics, &[], Some("gone"), true).as_deref(), Some("dji"));
    }

    #[test]
    fn his_own_order() {
        let mics = [c("desk", Kind::Other, false), c("ds", Kind::Dualsense, false), c("dji", Kind::Dji, false)];
        assert_eq!(preferred(&mics, &order(&["dualsense", "dji"]), None, true).as_deref(), Some("ds"));
        assert_eq!(preferred(&mics, &order(&["id:desk", "dji", "dualsense"]), None, true).as_deref(), Some("desk"));
        let ranked: Vec<&str> = ranked(&mics, &order(&["dualsense"])).iter().map(|(c, _)| c.id.as_str()).collect();
        assert_eq!(ranked, vec!["ds", "desk", "dji"], "unnamed mics follow as Windows lists them");
        assert_eq!(preferred(&mics, &[], None, false), None, "the order off: Windows' own");
    }

    #[test]
    fn a_switched_off_transmitter_is_skipped_after_two_quiet_looks() {
        let (quiet, off) = silence_step(0, Some(0.0));
        assert_eq!((quiet, off), (1, false));
        let (quiet, off) = silence_step(quiet, Some(0.0001));
        assert_eq!((quiet, off), (2, true));
        assert_eq!(silence_step(quiet, None), (2, true), "a look that didn't open changes nothing");
        assert_eq!(silence_step(quiet, Some(0.01)), (0, false), "sound again: back");
    }

    #[test]
    fn moving_a_mic_in_the_order() {
        let shown = order(&["dji", "dualsense", "id:desk"]);
        assert_eq!(moved(&shown, 2, true), order(&["dji", "id:desk", "dualsense"]));
        assert_eq!(moved(&shown, 0, true), shown, "already first");
        assert_eq!(moved(&shown, 2, false), shown, "already last");
        assert_eq!(moved(&shown, 9, false), shown);
    }
}
