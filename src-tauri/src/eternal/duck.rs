//! Core 2.5.0 (voice item 2, "the TV quiets while you talk"): while he holds Y ("listening") and while Jarvis answers
//! ("speaking"), every other app's sound (games, music players, video, browsers) drops to about 20% of its own level,
//! with a short fade, and comes back to exactly the level it had once no reason is left.
//!
//! Only each app's own audio session level is moved (Windows' per-app volume, ISimpleAudioVolume). The master volume,
//! the TV's volume and every mute are never touched. Core's own sessions (Core and the web views it started) are left
//! alone: Jarvis's voice plays there, and Core's own music is held by the page while he listens (search/voice.ts).
//! A session whose level was changed by someone else while lowered keeps that new level.
//!
//! If Core stops while lowered, a small marker (%LOCALAPPDATA%\Core\voice\duck.json: session ids and levels, nothing
//! else) lets the next start put those levels back. Log lines: "[core:voice] ducked N sessions" / "restored N".

use std::collections::{BTreeSet, HashMap};
use std::sync::atomic::{AtomicBool, Ordering};
use std::sync::{Condvar, Mutex};
use std::time::Duration;

/// How far other apps go: a fifth of their own level.
pub const LEVEL: f32 = 0.2;
const FADE_STEPS: u32 = 5;
const FADE_STEP: Duration = Duration::from_millis(30);
/// A level read back within this of what Core set counts as untouched.
const SAME: f32 = 0.02;

struct Wanted { reasons: BTreeSet<String>, turn: u64 }

static WANTED: Mutex<Wanted> = Mutex::new(Wanted { reasons: BTreeSet::new(), turn: 0 });
static WAKE: Condvar = Condvar::new();
static STARTED: AtomicBool = AtomicBool::new(false);

fn wanted<T>(work: impl FnOnce(&mut Wanted) -> T) -> T { work(&mut WANTED.lock().unwrap_or_else(|e| e.into_inner())) }

/// Lowers other apps while `reason` is active ("listening" or "speaking").
pub fn duck(reason: &str) {
    let changed = wanted(|w| { let new = w.reasons.insert(reason.to_owned()); if new { w.turn += 1; } new });
    if changed { start(); WAKE.notify_all(); }
}

/// Ends `reason`; levels come back once no reason is left.
pub fn unduck(reason: &str) {
    let changed = wanted(|w| { let gone = w.reasons.remove(reason); if gone { w.turn += 1; } gone });
    if changed { WAKE.notify_all(); }
}

/// Whether anything is lowered for a reason right now.
pub fn active() -> bool { wanted(|w| !w.reasons.is_empty()) }

/// The bookkeeping, kept apart from Windows so it can be tested.
pub mod ledger {
    use super::{LEVEL, SAME};
    use std::collections::HashMap;

    #[derive(Clone, Copy, Debug, PartialEq, serde::Serialize, serde::Deserialize)]
    pub struct Lowered { pub before: f32, pub set: f32 }

    #[derive(Default, Debug)]
    pub struct Ledger { pub entries: HashMap<String, Lowered> }

    impl Ledger {
        /// A session seen while ducking: the level to lower it to, or None if it's already handled (or silent).
        pub fn lower(&mut self, id: &str, current: f32) -> Option<f32> {
            if self.entries.contains_key(id) { return None; }
            let current = current.clamp(0.0, 1.0);
            let set = (current * LEVEL).clamp(0.0, 1.0);
            if current <= 0.0 { return None; }
            self.entries.insert(id.to_owned(), Lowered { before: current, set });
            Some(set)
        }

        /// What to put back: each session still at the level Core set goes back to exactly where it was. Sessions that
        /// were changed meanwhile, or are gone, are left as they are. The ledger is empty afterwards.
        pub fn restore(&mut self, current: &HashMap<String, f32>) -> Vec<(String, Lowered)> {
            let mut back: Vec<(String, Lowered)> = self.entries.drain()
                .filter(|(id, lowered)| current.get(id).is_some_and(|level| (level - lowered.set).abs() <= SAME))
                .collect();
            back.sort_by(|a, b| a.0.cmp(&b.0));
            back
        }

        pub fn is_empty(&self) -> bool { self.entries.is_empty() }
        pub fn len(&self) -> usize { self.entries.len() }
    }
}

use ledger::{Ledger, Lowered};

fn marker() -> Option<std::path::PathBuf> {
    std::env::var_os("LOCALAPPDATA").map(|root| std::path::PathBuf::from(root).join("Core").join("voice").join("duck.json"))
}

fn write_marker(ledger: &Ledger) {
    let Some(path) = marker() else { return };
    if let Some(dir) = path.parent() { let _ = std::fs::create_dir_all(dir); }
    let Ok(text) = serde_json::to_string(&ledger.entries) else { return };
    let temp = path.with_extension("json.tmp");
    if std::fs::write(&temp, text).is_ok() { let _ = std::fs::rename(&temp, &path); }
}

fn clear_marker() {
    if let Some(path) = marker() { let _ = std::fs::remove_file(path); }
}

/// Core 2.5.0: at start, puts back levels a previous run lowered and couldn't restore (it stopped while ducked).
pub fn recover() {
    let Some(path) = marker() else { return };
    let Ok(text) = std::fs::read_to_string(&path) else { return };
    let entries: HashMap<String, Lowered> = serde_json::from_str(&text).unwrap_or_default();
    let _ = std::thread::Builder::new().name("Core duck recover".into()).spawn(move || {
        let _com = platform::Com::join();
        let mut ledger = Ledger { entries };
        let sessions = platform::sessions();
        let now: HashMap<String, f32> = sessions.iter().filter_map(|s| Some((s.id.clone(), s.level()?))).collect();
        let back = ledger.restore(&now);
        for (id, lowered) in &back {
            if let Some(session) = sessions.iter().find(|s| &s.id == id) { session.set(lowered.before); }
        }
        clear_marker();
        crate::log::info(&format!("[core:voice] restored {} sessions a previous run had lowered", back.len()));
    });
}

fn start() {
    // Tests check the bookkeeping only; they never move a real app's sound.
    if cfg!(test) { return; }
    if STARTED.swap(true, Ordering::SeqCst) { return; }
    let _ = std::thread::Builder::new().name("Core duck".into()).spawn(worker);
}

fn fade(sessions: &[(&platform::Session, f32, f32)]) {
    for step in 1..=FADE_STEPS {
        let k = step as f32 / FADE_STEPS as f32;
        for (session, from, to) in sessions { session.set(from + (to - from) * k); }
        if step < FADE_STEPS { std::thread::sleep(FADE_STEP); }
    }
}

fn worker() {
    let _com = platform::Com::join();
    let mut ledger = Ledger::default();
    // 3.4.0 (code check 54): each lowered session's program, so one that closes while lowered gets its level back later
    // (duck_pending.rs); 3.3.0 kept sessions by their own id only, which a new run of the program never has.
    let mut programs: HashMap<String, String> = HashMap::new();
    let mut logged = false;
    loop {
        let want = {
            let guard = WANTED.lock().unwrap_or_else(|e| e.into_inner());
            // While lowered, look again every second for an app that started making sound since.
            let wait = if ledger.is_empty() && guard.reasons.is_empty() { Duration::from_secs(3600) } else { Duration::from_secs(1) };
            let (guard, _) = WAKE.wait_timeout(guard, wait).unwrap_or_else(|e| e.into_inner());
            !guard.reasons.is_empty()
        };
        if want {
            let sessions = platform::sessions();
            let own = platform::own_pids();
            let mut lowered = Vec::new();
            for session in sessions.iter().filter(|s| !own.contains(&s.pid)) {
                let Some(level) = session.level() else { continue };
                if ledger.entries.contains_key(&session.id) { continue; }
                let exe = super::duck_pending::exe_of(session.pid);
                // A program that closed while lowered comes back at the level Core set: its own level is the one kept.
                let base = exe.as_deref().and_then(super::duck_pending::kept)
                    .filter(|kept| (level - kept.set).abs() <= SAME).map_or(level, |kept| kept.before);
                if let Some(set) = ledger.lower(&session.id, base) {
                    if let Some(exe) = exe {
                        super::duck_pending::remember(&exe, super::duck_pending::Kept { before: base, set });
                        programs.insert(session.id.clone(), exe);
                    }
                    lowered.push((session, level, set));
                }
            }
            if !lowered.is_empty() {
                // The reason may have ended while the sessions were read: then don't lower at all.
                if wanted(|w| w.reasons.is_empty()) {
                    for (session, _, _) in &lowered {
                        ledger.entries.remove(&session.id);
                        if let Some(exe) = programs.remove(&session.id) { super::duck_pending::forget(&exe); }
                    }
                    continue;
                }
                write_marker(&ledger);
                fade(&lowered);
                if !logged { crate::log::info(&format!("[core:voice] ducked {} sessions", lowered.len())); logged = true; }
                else { crate::log::info(&format!("[core:voice] ducked {} more sessions", lowered.len())); }
            }
        } else if !ledger.is_empty() {
            let sessions = platform::sessions();
            let now: HashMap<String, f32> = sessions.iter().filter_map(|s| Some((s.id.clone(), s.level()?))).collect();
            let total = ledger.len();
            // 3.4.0: sessions gone (their program closed while lowered) stay kept by program until it comes back.
            let gone: Vec<String> = ledger.entries.keys().filter(|id| !now.contains_key(*id)).cloned().collect();
            for id in ledger.entries.keys() {
                if gone.contains(id) { continue; }
                if let Some(exe) = programs.get(id) { super::duck_pending::forget(exe); }
            }
            if gone.iter().any(|id| programs.contains_key(id)) { super::duck_pending::watch(); }
            programs.clear();
            let back = ledger.restore(&now);
            let fades: Vec<(&platform::Session, f32, f32)> = back.iter()
                .filter_map(|(id, lowered)| sessions.iter().find(|s| &s.id == id).map(|s| (s, lowered.set, lowered.before)))
                .collect();
            fade(&fades);
            clear_marker();
            logged = false;
            let left = total - back.len();
            crate::log::info(&format!("[core:voice] restored {} sessions{}", back.len(),
                if left > 0 { format!(" ({left} changed or closed meanwhile, left as they are)") } else { String::new() }));
        }
    }
}

#[cfg(windows)]
mod platform {
    use windows::core::{Interface, HRESULT, PWSTR};
    use windows::Win32::Media::Audio::{eRender, AudioSessionStateExpired, IAudioSessionControl2, IAudioSessionManager2,
        IMMDeviceEnumerator, ISimpleAudioVolume, MMDeviceEnumerator, DEVICE_STATE_ACTIVE};
    use windows::Win32::System::Com::{CoCreateInstance, CoInitializeEx, CoTaskMemFree, CoUninitialize, CLSCTX_ALL, COINIT_MULTITHREADED};

    pub struct Com(bool);
    impl Com {
        pub fn join() -> Self { Self(unsafe { CoInitializeEx(None, COINIT_MULTITHREADED) }.is_ok()) }
    }
    impl Drop for Com {
        fn drop(&mut self) { if self.0 { unsafe { CoUninitialize() }; } }
    }

    pub struct Session { pub id: String, pub pid: u32, volume: ISimpleAudioVolume }

    impl Session {
        pub fn level(&self) -> Option<f32> { unsafe { self.volume.GetMasterVolume() }.ok().map(|level| level.clamp(0.0, 1.0)) }
        /// The session's own level only (never its mute, never the master volume).
        pub fn set(&self, level: f32) { unsafe { let _ = self.volume.SetMasterVolume(level.clamp(0.0, 1.0), std::ptr::null()); } }
    }

    fn take_string(value: PWSTR) -> Option<String> {
        if value.is_null() { return None; }
        let text = unsafe { value.to_string() }.ok();
        unsafe { CoTaskMemFree(Some(value.0 as *const _)) };
        text
    }

    /// Every app session on every active output, except Windows' system sounds and sessions that have ended.
    pub fn sessions() -> Vec<Session> {
        let mut out = Vec::new();
        unsafe {
            let Ok(list) = CoCreateInstance::<_, IMMDeviceEnumerator>(&MMDeviceEnumerator, None, CLSCTX_ALL) else { return out };
            let Ok(devices) = list.EnumAudioEndpoints(eRender, DEVICE_STATE_ACTIVE) else { return out };
            for index in 0..devices.GetCount().unwrap_or(0) {
                let Ok(device) = devices.Item(index) else { continue };
                let Ok(manager) = device.Activate::<IAudioSessionManager2>(CLSCTX_ALL, None) else { continue };
                let Ok(list) = manager.GetSessionEnumerator() else { continue };
                for entry in 0..list.GetCount().unwrap_or(0) {
                    let Ok(item) = list.GetSession(entry) else { continue };
                    if item.GetState().ok() == Some(AudioSessionStateExpired) { continue; }
                    let Ok(control) = item.cast::<IAudioSessionControl2>() else { continue };
                    // S_OK: Windows' system sounds. S_FALSE: an app's session.
                    if control.IsSystemSoundsSession() != HRESULT(1) { continue; }
                    let mut pid = 0;
                    let status = (control.vtable().GetProcessId)(control.as_raw(), &mut pid);
                    if status != HRESULT(0) || pid == 0 { continue; }
                    let Some(id) = control.GetSessionInstanceIdentifier().ok().and_then(take_string) else { continue };
                    let Ok(volume) = item.cast::<ISimpleAudioVolume>() else { continue };
                    out.push(Session { id, pid, volume });
                }
            }
        }
        out
    }

    /// Core itself and the web views it started (Jarvis's voice plays there).
    pub fn own_pids() -> Vec<u32> {
        use sysinfo::{Pid, ProcessRefreshKind, ProcessesToUpdate, System};
        let mut processes = System::new();
        processes.refresh_processes_specifics(ProcessesToUpdate::All, true, ProcessRefreshKind::nothing());
        let own = Pid::from_u32(std::process::id());
        let mut pids = vec![std::process::id()];
        for (pid, process) in processes.processes() {
            let mut node = *pid;
            let mut current = process;
            for _ in 0..12 {
                if node == own { pids.push(pid.as_u32()); break; }
                if !current.name().eq_ignore_ascii_case("msedgewebview2.exe") { break; }
                let Some(parent) = current.parent() else { break };
                let Some(next) = processes.process(parent) else { if parent == own { pids.push(pid.as_u32()); } break };
                node = parent;
                current = next;
            }
        }
        pids.sort_unstable();
        pids.dedup();
        pids
    }
}

#[cfg(not(windows))]
mod platform {
    pub struct Com;
    impl Com { pub fn join() -> Self { Self } }
    pub struct Session { pub id: String, pub pid: u32 }
    impl Session {
        pub fn level(&self) -> Option<f32> { None }
        pub fn set(&self, _: f32) {}
    }
    pub fn sessions() -> Vec<Session> { Vec::new() }
    pub fn own_pids() -> Vec<u32> { vec![std::process::id()] }
}

#[cfg(test)]
mod tests {
    use super::ledger::*;
    use std::collections::HashMap;

    #[test]
    fn restores_exactly_the_levels_that_were_there() {
        let mut ledger = Ledger::default();
        assert_eq!(ledger.lower("game", 0.8), Some(0.8 * 0.2));
        assert_eq!(ledger.lower("browser", 0.35), Some(0.35 * 0.2));
        assert_eq!(ledger.lower("game", 0.16), None, "a session is lowered once, not again from its lowered level");
        let now: HashMap<String, f32> = [("game".to_owned(), 0.16), ("browser".to_owned(), 0.07)].into();
        let back = ledger.restore(&now);
        assert_eq!(back.len(), 2);
        assert_eq!(back[0], ("browser".to_owned(), Lowered { before: 0.35, set: 0.35 * 0.2 }));
        assert_eq!(back[1].1.before, 0.8);
        assert!(ledger.is_empty());
    }

    #[test]
    fn a_level_changed_meanwhile_or_a_closed_app_is_left_alone() {
        let mut ledger = Ledger::default();
        ledger.lower("game", 1.0);
        ledger.lower("music", 0.5);
        ledger.lower("closed", 0.5);
        let now: HashMap<String, f32> = [("game".to_owned(), 0.6), ("music".to_owned(), 0.1)].into();
        let back = ledger.restore(&now);
        assert_eq!(back, vec![("music".to_owned(), Lowered { before: 0.5, set: 0.1 })]);
        assert!(ledger.is_empty(), "nothing is kept once restored");
    }

    #[test]
    fn a_silent_session_is_not_touched() {
        let mut ledger = Ledger::default();
        assert_eq!(ledger.lower("muted-by-him", 0.0), None);
        assert!(ledger.is_empty());
    }

    #[test]
    fn the_marker_round_trips() {
        let mut ledger = Ledger::default();
        ledger.lower("{0.0.0}|game.exe", 0.9);
        let text = serde_json::to_string(&ledger.entries).unwrap();
        let back: HashMap<String, Lowered> = serde_json::from_str(&text).unwrap();
        assert_eq!(back, ledger.entries);
        assert!(!text.contains("words") && !text.contains("text"));
    }

    #[test]
    fn reasons_overlap() {
        super::duck("listening");
        super::duck("speaking");
        super::unduck("listening");
        assert!(super::active(), "Jarvis still speaking keeps the TV low");
        super::unduck("speaking");
        assert!(!super::active());
    }
}
