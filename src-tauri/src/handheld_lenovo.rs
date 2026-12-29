//! The power limit and the battery protection of a Legion Go, through the WMI classes Lenovo's firmware offers.
//!
//! The classes, the ids of the limits and the capability bits are those Lenovo Legion Toolkit (GPL-3.0) uses, written
//! again here; that of the battery protection is the one the Linux kernel's driver uses. The ranges are read from the
//! device each time. A limit only counts in the custom profile; choosing any other profile makes the
//! firmware drop it.
//!
//! Windows may keep these classes for administrators. Then the elevated task answers, the one that already serves a
//! game that moved (gog_move.rs). Its request is a file any program of this account can write, so nothing in it is
//! believed: the model, the capability and the range are checked again by whoever does the work.

use crate::{handheld::{board, Board, Limit, Limits, Order, Reading}, wmi};
use serde::{Deserialize, Serialize};
use std::path::PathBuf;
use std::sync::{atomic::{AtomicBool, Ordering}, mpsc, Arc};
use std::time::{Duration, Instant};
use windows::core::w;
use windows::Win32::System::Wmi::IWbemServices;

/// The profile in which the limits below count.
pub(crate) const CUSTOM: u32 = 0xFF;
const BALANCED: u32 = 2;
const PERFORMANCE: u32 = 3;
const PROFILES: &str = "LENOVO_GAMEZONE_DATA";
const FEATURES: &str = "LENOVO_OTHER_METHOD";
/// Sustained limit, slow boost, fast boost, in the order they are written.
const RAILS: [u32; 3] = [0x0102_FF00, 0x0101_FF00, 0x0103_FF00];
const LONG_LIFE_CHARGE: u32 = 0x0301_0001;
/// There, readable and writable.
const USABLE: u32 = 0b111;
const REQUEST_AGE: Duration = Duration::from_secs(10);

#[derive(Clone, Copy, Debug, PartialEq)]
struct Range { min: u32, max: u32, step: u32 }

impl Range {
    fn new(capability: u32, min: u32, max: u32, step: u32) -> Option<Self> {
        (capability & USABLE == USABLE && min >= 1 && min <= max && max <= 255).then_some(Self { min, max, step: step.max(1) })
    }

    /// Never past the maker's own range for the model, on the charger or on battery.
    fn within(self, min: u32, max: u32) -> Option<Self> {
        let range = Self { min: self.min.max(min), max: self.max.min(max), ..self };
        (range.min <= range.max).then_some(range)
    }

    fn fit(self, watts: u32) -> u32 {
        let watts = watts.clamp(self.min, self.max);
        watts - (watts - self.min) % self.step
    }
}

// ---- The device -----------------------------------------------------------------------------

fn profile(services: &IWbemServices) -> Option<u32> { wmi::call(services, PROFILES, "GetSmartFanMode", &[], Some(w!("Data"))) }

fn choose_profile(services: &IWbemServices, wanted: u32) -> Option<()> {
    wmi::call(services, PROFILES, "SetSmartFanMode", &[(w!("Data"), wanted)], None)?;
    for _ in 0..10 {
        if profile(services) == Some(wanted) { return Some(()); }
        std::thread::sleep(Duration::from_millis(100));
    }
    None
}

fn feature(services: &IWbemServices, id: u32) -> Option<u32> {
    wmi::call(services, FEATURES, "GetFeatureValue", &[(w!("IDs"), id)], Some(w!("value")))
}

fn change_feature(services: &IWbemServices, id: u32, value: u32) -> Option<()> {
    wmi::call(services, FEATURES, "SetFeatureValue", &[(w!("IDs"), id), (w!("value"), value)], None).map(|_| ())
}

/// The range of each of the three limits, as the device gives them. All three or none.
fn ranges(services: &IWbemServices, limits: Limits) -> Option<[Range; 3]> {
    let range = |id: u32| wmi::matching_row(services, "SELECT * FROM LENOVO_CAPABILITY_DATA_01", |row| {
        if wmi::number(row, w!("IDs"))? != id { return None; }
        Some([wmi::number(row, w!("Capability"))?, wmi::number(row, w!("MinValue"))?, wmi::number(row, w!("MaxValue"))?, wmi::number(row, w!("Step"))?])
    }).and_then(|[capability, min, max, step]| Range::new(capability, min, max, step));
    Some([range(RAILS[0])?.within(limits.min, limits.top())?, range(RAILS[1])?, range(RAILS[2])?])
}

fn charge(services: &IWbemServices) -> Option<bool> {
    let capability = wmi::matching_row(services, "SELECT * FROM LENOVO_CAPABILITY_DATA_00", |row| {
        if wmi::number(row, w!("IDs"))? != LONG_LIFE_CHARGE { return None; }
        wmi::number(row, w!("Capability"))
    })?;
    if capability & USABLE != USABLE { return None; }
    match feature(services, LONG_LIFE_CHARGE)? { 0 => Some(false), 1 => Some(true), _ => None }
}

/// Stops at the first refusal and leaves the profile the device had. Done only when all three are read back.
fn write(services: &IWbemServices, limits: Limits, rails: [u32; 3]) -> Option<()> {
    let ranges = ranges(services, limits)?;
    let before = profile(services)?;
    let wanted: Vec<(u32, u32)> = RAILS.into_iter().zip(ranges.into_iter().zip(rails)).map(|(id, (range, watts))| (id, range.fit(watts))).collect();
    let change = || {
        if before != CUSTOM { choose_profile(services, CUSTOM)?; }
        for (id, watts) in &wanted { change_feature(services, *id, *watts)?; }
        for _ in 0..5 {
            if wanted.iter().all(|(id, watts)| feature(services, *id) == Some(*watts)) { return Some(()); }
            std::thread::sleep(Duration::from_millis(100));
        }
        None
    };
    let done = change();
    if done.is_none() && (1..=PERFORMANCE).contains(&before) { let _ = choose_profile(services, before); }
    done
}

fn perform(limits: Limits, order: Order) -> Option<Reading> {
    let _com = wmi::Com::join();
    let services = wmi::connect().ok()?;
    match order {
        Order::Read => {}
        // The boosts are raised to their own minimum where the limit is lower.
        Order::Limit(watts) => write(&services, limits, [watts; 3])?,
        Order::Rails(rails) => write(&services, limits, rails)?,
        // Quiet, balanced or performance. Never the "extreme" one, which these models announce and do not support.
        Order::Mode(mode) => if (1..=PERFORMANCE).contains(&mode) { choose_profile(&services, mode)? } else { return None },
        Order::Charge(on) => {
            charge(&services)?;
            change_feature(&services, LONG_LIFE_CHARGE, u32::from(on))?;
            if charge(&services) != Some(on) { return None; }
        }
    }
    let limit = ranges(&services, limits).map(|[sustained, ..]| Limit {
        min: sustained.min, max: sustained.max,
        // A device whose custom profile was never used may have nothing to say here.
        rails: RAILS.map(|id| feature(&services, id).filter(|watts| *watts <= 255).unwrap_or(0)),
    });
    Some(Reading { mode: profile(&services), limit, charge: charge(&services) })
}

/// The profile to go back to: the one before, or balanced when that one was not an ordinary one.
pub(crate) fn plain_profile(before: Option<u32>) -> u32 { before.filter(|mode| (1..=PERFORMANCE).contains(mode)).unwrap_or(BALANCED) }

// ---- The elevated task ----------------------------------------------------------------------

#[derive(Serialize, Deserialize)]
struct Request { nonce: String, order: Order }

#[derive(Serialize, Deserialize)]
struct Reply { nonce: String, reading: Option<Reading> }

fn valid_nonce(nonce: &str) -> bool { nonce.len() == 16 && nonce.bytes().all(|byte| byte.is_ascii_hexdigit()) }

/// The answer is a file as well: a range that makes no sense is no answer.
fn sane(reading: &Reading) -> bool {
    reading.limit.is_none_or(|limit| limit.min >= 1 && limit.min <= limit.max && limit.max <= 255 && limit.rails.iter().all(|watts| *watts <= 255))
}

fn exchange_dir() -> Option<PathBuf> { Some(PathBuf::from(std::env::var_os("LOCALAPPDATA")?).join("Aster").join("handheld")) }

/// Windows can let a program list these classes and refuse to run their methods: half an answer is not one.
fn answered(reading: &Reading) -> bool { reading.mode.is_some() && (reading.limit.is_some() || reading.charge.is_some()) }

/// Does it here where Windows allows, through the elevated task where it does not.
pub(crate) fn ask(limits: Limits, order: Order, patience: Duration) -> Option<Reading> {
    static NEEDS_RIGHTS: AtomicBool = AtomicBool::new(false);
    if !NEEDS_RIGHTS.load(Ordering::Acquire) {
        if let Some(reading) = perform(limits, order).filter(answered) { return Some(reading); }
    }
    let answer = through_task(order, patience);
    // Only once the task has shown that it does better: a device still waking up says nothing about rights.
    if order == Order::Read && answer.is_some() { NEEDS_RIGHTS.store(true, Ordering::Release); }
    answer
}

fn through_task(order: Order, patience: Duration) -> Option<Reading> {
    use std::hash::{BuildHasher, Hasher};
    if !matches!(crate::gog_move::availability(), crate::gog_move::Availability::Ready) { return None; }
    let dir = exchange_dir()?;
    std::fs::create_dir_all(&dir).ok()?;
    let (request, reply) = (dir.join("request"), dir.join("reply"));
    let _ = std::fs::remove_file(&reply);
    let mut hasher = std::collections::hash_map::RandomState::new().build_hasher();
    hasher.write_u32(std::process::id());
    let nonce = format!("{:016x}", hasher.finish());
    // Whole at once: a task already at work looks here all the time and would take away half a request.
    let draft = dir.join("request.new");
    std::fs::write(&draft, serde_json::to_vec(&Request { nonce: nonce.clone(), order }).ok()?).ok()?;
    std::fs::rename(&draft, &request).ok()?;
    let started = Instant::now();
    let mut asked = started;
    if !crate::gog_move::run_task() {
        let _ = std::fs::remove_file(&request);
        return None;
    }
    while started.elapsed() < patience {
        let answer = std::fs::read(&reply).ok().and_then(|bytes| serde_json::from_slice::<Reply>(&bytes).ok());
        if let Some(answer) = answer.filter(|answer| answer.nonce == nonce) {
            let _ = std::fs::remove_file(&reply);
            return answer.reading.filter(sane);
        }
        // The task runs once at a time and does not queue: asked while another one was ending, it never started.
        if asked.elapsed() > Duration::from_millis(1500) && request.exists() {
            asked = Instant::now();
            crate::gog_move::run_task();
        }
        std::thread::sleep(Duration::from_millis(50));
    }
    let _ = std::fs::remove_file(&request);
    crate::log::warn("handheld: the elevated task did not answer");
    None
}

/// One waiting request, checked, carried out, answered. False when there is none.
fn serve(limits: Limits) -> bool {
    use std::io::Read;
    let Some(dir) = crate::gog_move::task_folder(exchange_dir()) else { return false };
    let file = dir.join("request");
    let Ok(meta) = std::fs::metadata(&file) else { return false };
    let fresh = meta.modified().ok().and_then(|at| at.elapsed().ok()).is_some_and(|age| age <= REQUEST_AGE);
    let mut text = String::new();
    // Written by anybody: only as much as a request takes.
    let read = std::fs::File::open(&file).is_ok_and(|file| file.take(512).read_to_string(&mut text).is_ok());
    let _ = std::fs::remove_file(&file);
    if !fresh || !read { return false; }
    let Some(request) = serde_json::from_str::<Request>(&text).ok().filter(|request| valid_nonce(&request.nonce)) else { return true };
    let reply = Reply { reading: perform(limits, request.order), nonce: request.nonce };
    if let Ok(bytes) = serde_json::to_vec(&reply) {
        let _ = crate::gog_move::task_answer(&dir, &bytes);
    }
    true
}

/// The elevated task's half. True when the task has nothing left to do.
pub(crate) fn run_task_request() -> bool {
    let Some(Board::Lenovo(limits)) = board() else { return false };
    // A game waiting to be held still goes first: `beside` answers this request meanwhile.
    if crate::setup_pad::request_waiting() || !serve(limits) { return false; }
    // Windows starts this task once at a time. Whatever was asked while this one worked would be lost with it, so it
    // stays a moment longer: opening the Control Center over a game asks for both together.
    let mut last = Instant::now();
    while last.elapsed() < Duration::from_secs(1) {
        if crate::setup_pad::request_waiting() { return false; }
        // The others that use this task ask it once and wait: they are answered here too.
        if serve(limits) || crate::gog_move::run_task_request() || crate::ubisoft_installs::run_task_request() { last = Instant::now(); }
        std::thread::sleep(Duration::from_millis(50));
    }
    !crate::setup_pad::request_waiting()
}

/// Answers while the same task holds a game still or drives a setup, which can take half an hour. On a thread of its
/// own: the game never waits for the device.
pub(crate) struct Beside { stop: Arc<AtomicBool>, done: mpsc::Receiver<()> }

pub(crate) fn beside() -> Option<Beside> {
    let Some(Board::Lenovo(limits)) = board() else { return None };
    let stop = Arc::new(AtomicBool::new(false));
    let (finished, done) = mpsc::channel();
    let ended = stop.clone();
    std::thread::Builder::new().name("handheld-limit".into()).spawn(move || {
        while !ended.load(Ordering::Acquire) {
            serve(limits);
            std::thread::sleep(Duration::from_millis(100));
        }
        let _ = finished.send(());
    }).ok()?;
    Some(Beside { stop, done })
}

impl Drop for Beside {
    /// A change under way is finished before the helper ends, never waited for longer than this.
    fn drop(&mut self) {
        self.stop.store(true, Ordering::Release);
        let _ = self.done.recv_timeout(Duration::from_secs(3));
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn a_range_is_the_devices_and_never_past_the_models() {
        let device = Range::new(0b111, 1, 45, 1).unwrap();
        assert_eq!(device.within(5, 30), Some(Range { min: 5, max: 30, step: 1 }));
        assert_eq!(Range::new(0b111, 8, 25, 1).unwrap().within(5, 30), Some(Range { min: 8, max: 25, step: 1 }));
        assert_eq!(Range::new(0b111, 40, 45, 1).unwrap().within(5, 30), None);
        // Not there, not readable or not writable; or a range that makes no sense.
        for (capability, min, max) in [(0, 5, 30), (0b011, 5, 30), (0b101, 5, 30), (0b110, 5, 30), (0b111, 30, 5), (0b111, 0, 30), (0b111, 5, 4000)] {
            assert_eq!(Range::new(capability, min, max, 1), None, "{capability:b} {min} {max}");
        }
    }

    #[test]
    fn a_value_lands_on_a_step_inside_the_range() {
        let range = Range::new(0b111, 5, 30, 5).unwrap();
        assert_eq!([0, 5, 9, 10, 29, 30, 4000].map(|watts| range.fit(watts)), [5, 5, 5, 10, 25, 30, 30]);
        // A device that gives no step moves one watt at a time.
        assert_eq!(Range::new(0b111, 5, 30, 0).unwrap().fit(17), 17);
    }

    #[test]
    fn a_request_that_is_not_one_of_ours_is_dropped() {
        for text in ["", "{}", r#"{"nonce":"0123456789abcdef"}"#, r#"{"nonce":"0123456789abcdef","order":{"Fan":100}}"#,
            r#"{"nonce":"0123456789abcdef","order":{"Rails":[1,2]}}"#, r#"{"nonce":"0123456789abcdef","order":{"Limit":-1}}"#] {
            assert!(serde_json::from_str::<Request>(text).is_err(), "{text}");
        }
        let text = serde_json::to_string(&Request { nonce: "0123456789abcdef".into(), order: Order::Limit(15) }).unwrap();
        assert!(text.len() < 512);
        assert_eq!(serde_json::from_str::<Request>(&text).unwrap().order, Order::Limit(15));
        assert!(valid_nonce("0123456789abcdef") && !valid_nonce("0123456789abcde") && !valid_nonce("0123456789abcdeg"));
    }

    #[test]
    fn an_answer_with_an_impossible_range_is_no_answer() {
        let reading = |min, max, rails| Reading { mode: Some(2), limit: Some(Limit { min, max, rails }), charge: None };
        assert!(sane(&reading(5, 30, [0, 0, 0])));
        assert!(sane(&Reading { mode: None, limit: None, charge: Some(true) }));
        for wrong in [reading(30, 5, [5; 3]), reading(0, 30, [5; 3]), reading(5, 300, [5; 3]), reading(5, 30, [5, 5, 4000])] { assert!(!sane(&wrong)); }
    }

    #[test]
    fn the_profile_given_back_is_always_an_ordinary_one() {
        assert_eq!([Some(1), Some(2), Some(3)].map(plain_profile), [1, 2, 3]);
        assert_eq!([None, Some(0), Some(CUSTOM), Some(0xE0)].map(plain_profile), [BALANCED; 4]);
    }

    #[test]
    fn nothing_is_served_on_a_pc_that_is_not_a_legion_go() {
        if matches!(board(), Some(Board::Lenovo(_))) { return; }
        assert!(!run_task_request());
        assert!(beside().is_none());
    }
}
