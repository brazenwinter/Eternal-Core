//! Handheld PCs: which one this is, its maker's own program, and the power limit its maker lets a program set.
//!
//! Only what the maker left on the device is used: ASUS' ACPI device (handheld_asus.rs) and Lenovo's WMI classes
//! (handheld_lenovo.rs). Nothing is installed, no service is stopped, no fan is driven. A PC that is not named here
//! has no rows, no thread and no file.
//!
//! The ids, the order of the writes and the ranges are those of G-Helper by seerge, Panel de Control by Hooandee and
//! Lenovo Legion Toolkit (all GPL-3.0), written again here.

use serde::{Deserialize, Serialize};

/// The watts a model takes: the least, the most on battery and the most on the charger.
#[derive(Clone, Copy, Debug, PartialEq)]
pub(crate) struct Limits { pub(crate) min: u32, battery: u32, charger: u32 }

impl Limits {
    pub(crate) fn top(&self) -> u32 { if on_charger() { self.charger } else { self.battery } }
}

#[derive(Clone, Copy, Debug, PartialEq)]
pub(crate) enum Board {
    /// With the least each of the two boosts takes.
    Asus(Limits, [u32; 2]),
    Lenovo(Limits),
    /// Recognised, with no way to set a limit that is known to work.
    Programs,
}

/// Asked of the device. After each one it is read again.
#[derive(Clone, Copy, Debug, PartialEq, Serialize, Deserialize)]
pub(crate) enum Order {
    Read,
    /// The limit in watts, the boosts with it.
    Limit(u32),
    /// Sustained limit, slow boost and fast boost as they were.
    Rails([u32; 3]),
    /// The maker's own power profile, by its number.
    Mode(u32),
    /// Spares the battery by stopping the charge early.
    Charge(bool),
}

#[derive(Clone, Copy, Debug, PartialEq, Serialize, Deserialize)]
pub(crate) struct Limit { pub(crate) min: u32, pub(crate) max: u32, pub(crate) rails: [u32; 3] }

#[derive(Clone, Copy, Debug, PartialEq, Serialize, Deserialize)]
pub(crate) struct Reading {
    pub(crate) mode: Option<u32>,
    /// Empty when the device did not answer for all three.
    pub(crate) limit: Option<Limit>,
    /// Empty where the device has no such choice.
    pub(crate) charge: Option<bool>,
}

fn board_of(maker: &str, product: &str, board_maker: &str, board: &str) -> Option<Board> {
    let [maker, product, board_maker, board] = [maker, product, board_maker, board].map(|text| text.trim().to_uppercase());
    let limits = |min, battery, charger| Limits { min, battery, charger };
    // ASUS names itself on every desktop board too: only the code of the handheld itself counts.
    let code = if board.starts_with("RC7") { board.as_str() } else { product.split([' ', '_']).find(|word| word.starts_with("RC7")).unwrap_or_default() };
    if (board_maker.starts_with("ASUS") || maker.starts_with("ASUS")) && !code.is_empty() {
        return Some(if code.starts_with("RC71") || code.starts_with("RC72") { Board::Asus(limits(7, 25, 30), [15, 15]) }
            else if code.starts_with("RC73XA") || code.starts_with("RC74XA") { Board::Asus(limits(7, 25, 35), [14, 19]) }
            // The ROG Xbox Ally went on drawing about 20 W when Panel de Control asked for 5: under what the firmware takes for the
            // boosts it keeps its own numbers. With the boosts of the X it is asked for nothing it refuses, up to ASUS' own 20 W.
            else if code.starts_with("RC73YA") { Board::Asus(limits(7, 20, 20), [14, 19]) }
            else { Board::Programs });
    }
    if maker == "LENOVO" {
        return match product.as_str() {
            "83E1" => Some(Board::Lenovo(limits(5, 30, 30))),
            "83L3" | "83N6" | "83Q2" | "83Q3" => Some(Board::Lenovo(limits(5, 33, 40))),
            "83N0" | "83N1" => Some(Board::Lenovo(limits(5, 30, 35))),
            _ => None,
        };
    }
    if maker.starts_with("MICRO-STAR") { return product.contains("CLAW").then_some(Board::Programs); }
    // The Zone is also sold under its factory's name, with its board as the only word of what it is.
    if [&maker, &board_maker].iter().any(|name| name.starts_with("ZOTAC") || name.starts_with("PC PARTNER")) {
        return (product.contains("GAMING ZONE") || board == "G0A1W").then_some(Board::Programs);
    }
    ["AYA", "GPD", "ONE-NETBOOK", "ONEXPLAYER", "AOKZOE"].iter().any(|name| maker.starts_with(name)).then_some(Board::Programs)
}

/// Read once: a PC does not become another one while Aster runs.
#[cfg(windows)]
pub(crate) fn board() -> Option<Board> {
    static BOARD: std::sync::OnceLock<Option<Board>> = std::sync::OnceLock::new();
    *BOARD.get_or_init(|| {
        let key = winreg::RegKey::predef(winreg::enums::HKEY_LOCAL_MACHINE).open_subkey(r"HARDWARE\DESCRIPTION\System\BIOS").ok()?;
        let read = |name: &str| key.get_value::<String, _>(name).unwrap_or_default();
        board_of(&read("SystemManufacturer"), &read("SystemProductName"), &read("BaseBoardManufacturer"), &read("BaseBoardProduct"))
    })
}

#[cfg(not(windows))]
pub(crate) fn board() -> Option<Board> { None }

/// Anything Windows does not call "on the charger" counts as battery, the lower of the two.
#[cfg(windows)]
fn on_charger() -> bool {
    use windows_sys::Win32::System::Power::{GetSystemPowerStatus, SYSTEM_POWER_STATUS};
    let mut status: SYSTEM_POWER_STATUS = unsafe { std::mem::zeroed() };
    unsafe { GetSystemPowerStatus(&mut status) != 0 && status.ACLineStatus == 1 }
}

#[cfg(not(windows))]
fn on_charger() -> bool { false }

/// The makers' programs by their Start menu names, and the one people put in their place.
const PROGRAMS: [&str; 7] = ["armoury crate", "legion space", "msi center m", "ayaspace", "onexconsole", "one launcher", "handheld companion"];

fn named_as_maker_app(name: &str) -> bool {
    let name = name.trim().to_lowercase();
    PROGRAMS.iter().any(|known| name.strip_prefix(known).is_some_and(|rest| rest.is_empty() || rest.starts_with(' ')))
}

/// The maker's program, on a handheld only: Armoury Crate is on many desktops too, where it stays an ordinary program.
pub(crate) fn maker_app(name: &str) -> bool { board().is_some() && named_as_maker_app(name) }

#[derive(Serialize)]
pub(crate) struct Power { min: u32, max: u32, watts: Option<u32> }

#[derive(Serialize)]
pub(crate) struct Status { power: Option<Power>, charge: Option<bool> }

const REFUSED: &str = "The device did not accept the power limit";
const CHARGE_REFUSED: &str = "Windows could not apply that power setting";

/// Nothing at all on a PC that has no limit to set: the panel never asks again there.
#[tauri::command]
pub(crate) async fn handheld_status() -> Option<Status> {
    if !power::here() { return None; }
    Some(tauri::async_runtime::spawn_blocking(power::status).await.ok().flatten().unwrap_or(Status { power: None, charge: None }))
}

/// No watts: the maker's own limits again.
#[tauri::command]
pub(crate) async fn handheld_set_limit(watts: Option<u32>) -> Result<Status, String> {
    tauri::async_runtime::spawn_blocking(move || power::set_limit(watts)).await.ok().flatten().ok_or_else(|| REFUSED.into())
}

#[tauri::command]
pub(crate) async fn handheld_set_charge(on: bool) -> Result<Status, String> {
    tauri::async_runtime::spawn_blocking(move || power::set_charge(on)).await.ok().flatten().ok_or_else(|| CHARGE_REFUSED.into())
}

pub(crate) use power::{leave, sleeping, start, stop, woke};

#[cfg(not(windows))]
mod power {
    use super::Status;
    pub(super) fn here() -> bool { false }
    pub(super) fn status() -> Option<Status> { None }
    pub(super) fn set_limit(_: Option<u32>) -> Option<Status> { None }
    pub(super) fn set_charge(_: bool) -> Option<Status> { None }
    pub(crate) fn start(_: &tauri::AppHandle) {}
    pub(crate) fn leave(_: &std::path::Path) {}
    pub(crate) fn stop() {}
    pub(crate) fn sleeping() {}
    pub(crate) fn woke() {}
}

/// The player's limit while Aster runs. What the device had comes back when Aster closes, and at the next start after a
/// crash or a power cut. Whoever changes the limit meanwhile, the maker's program included, is left alone.
#[cfg(windows)]
mod power {
    use super::{board, on_charger, Board, Order, Power, Reading, Status};
    use crate::{handheld_asus as asus, handheld_lenovo as lenovo, store::{write_whole, AppState}};
    use serde::{Deserialize, Serialize};
    use std::path::{Path, PathBuf};
    use std::sync::{atomic::{AtomicBool, AtomicU32, Ordering}, Mutex, MutexGuard};
    use std::time::{Duration, Instant};
    use tauri::{AppHandle, Emitter, Manager};

    /// Through the elevated task an answer takes a second or two.
    const PATIENCE: Duration = Duration::from_secs(8);
    const READING_AGE: Duration = Duration::from_secs(60);

    /// What the device had before Aster's limit.
    #[derive(Clone, Copy, Debug, PartialEq, Serialize, Deserialize)]
    struct Applied {
        mode: Option<u32>,
        rails: [u32; 3],
        /// What Aster gave it. Empty while it is being written: ended there, nobody knows how far it went.
        written: Option<[u32; 3]>,
    }

    /// Kept in a file of its own: a settings page opened earlier could save the old choice back.
    #[derive(Clone, Debug, Default, PartialEq, Serialize, Deserialize)]
    struct Note {
        device: String,
        /// The player's choice; empty is «Automatic».
        chosen: Option<u32>,
        applied: Option<Applied>,
    }

    struct Work { app: AppHandle, file: PathBuf, board: Board, note: Note }

    static WORK: Mutex<Option<Work>> = Mutex::new(None);
    /// One more at each change: a check left waiting by an earlier one is dropped.
    static CHANGE: AtomicU32 = AtomicU32::new(0);
    static CHARGER: AtomicBool = AtomicBool::new(false);
    /// Lenovo's last answer: opening a panel twice does not start the elevated task twice.
    static LAST: Mutex<Option<(Instant, Option<Reading>)>> = Mutex::new(None);

    fn lock() -> MutexGuard<'static, Option<Work>> { WORK.lock().unwrap_or_else(|error| error.into_inner()) }

    fn last() -> MutexGuard<'static, Option<(Instant, Option<Reading>)>> { LAST.lock().unwrap_or_else(|error| error.into_inner()) }

    fn kind(board: Board) -> &'static str {
        match board { Board::Asus(..) => "asus", Board::Lenovo(_) => "lenovo", Board::Programs => "" }
    }

    fn device(board: Board, order: Order, patience: Duration) -> Option<Reading> {
        let reading = match board {
            Board::Asus(limits, boost) => asus::perform(limits, boost, order),
            Board::Lenovo(limits) => lenovo::ask(limits, order, patience),
            Board::Programs => None,
        };
        *last() = (reading.is_some() || order == Order::Read).then(|| (Instant::now(), reading));
        reading
    }

    /// Whether the answer is enough to say who set the limit. A device that did not answer changed nothing.
    fn known(board: Board, now: &Reading, written: Option<[u32; 3]>) -> bool {
        let Some(limit) = now.limit else { return false };
        match (board, now.mode) {
            (Board::Lenovo(_), None) => false,
            (Board::Lenovo(_), Some(mode)) if mode != lenovo::CUSTOM => true,
            // An Ally may have the three limits without telling them (handheld_asus.rs).
            (Board::Asus(..), _) => true,
            _ => written.is_none() || limit.rails.iter().all(|watts| *watts > 0),
        }
    }

    /// Whether the device still has what Aster gave it.
    fn held(board: Board, now: &Reading, mode: Option<u32>, written: Option<[u32; 3]>) -> bool {
        // On a Legion Go the numbers stay readable in every profile and count in one.
        (!matches!(board, Board::Lenovo(_)) || now.mode == Some(lenovo::CUSTOM))
            && written.is_none_or(|rails| now.limit.is_some_and(|limit| match board {
                // Not told by an Ally: another profile chosen meanwhile is what shows that something else set them.
                Board::Asus(..) => limit.rails.iter().zip(rails).all(|(now, given)| *now == given || *now == 0)
                    && (now.mode == mode || !limit.rails.contains(&0)),
                _ => limit.rails == rails,
            }))
    }

    /// How the device goes back: the profile it was in, which brings its own limits, or the three numbers it had.
    fn way_back(board: Board, before: &Applied) -> Order {
        match board {
            Board::Asus(..) => match before.mode {
                Some(mode) if mode <= 2 => Order::Mode(mode),
                _ if before.rails.iter().all(|watts| *watts > 0) => Order::Rails(before.rails),
                _ => Order::Mode(0),
            },
            _ if before.mode == Some(lenovo::CUSTOM) && before.rails.iter().all(|watts| *watts > 0) => Order::Rails(before.rails),
            _ => Order::Mode(lenovo::plain_profile(before.mode)),
        }
    }

    /// A note that is there and cannot be read is not a missing one. One from another device says nothing about this one.
    fn read_note(path: &Path, device: &str) -> std::io::Result<Note> {
        let fresh = || Note { device: device.to_owned(), ..Default::default() };
        match std::fs::read(path) {
            Ok(bytes) => Ok(serde_json::from_slice::<Note>(&bytes).ok().filter(|note| note.device == device).unwrap_or_else(fresh)),
            Err(error) if error.kind() == std::io::ErrorKind::NotFound => Ok(fresh()),
            Err(error) => Err(error),
        }
    }

    /// Gives the device what it had. False: something else changed it, and it is left. None: it did not answer or accept.
    fn undo(board: Board, applied: &Applied, patience: Duration, blind: impl FnOnce()) -> Option<bool> {
        let now = device(board, Order::Read, patience).filter(|now| known(board, now, applied.written))?;
        if !held(board, &now, applied.mode, applied.written) { return Some(false); }
        // An Ally that does not tell its numbers goes through another profile: ended halfway, nobody knows whose it is.
        if matches!(board, Board::Asus(..)) && now.limit.is_some_and(|limit| limit.rails.contains(&0)) { blind(); }
        let mut after = device(board, way_back(board, applied), patience);
        // The firmware kept the numbers when its profile was chosen again.
        if matches!(board, Board::Asus(..)) && applied.rails.iter().all(|watts| *watts > 0)
            && after.is_some_and(|after| after.limit.is_some_and(|limit| !limit.rails.contains(&0)) && held(board, &after, applied.mode, applied.written)) {
            after = device(board, Order::Rails(applied.rails), patience);
        }
        after.map(|_| true)
    }

    /// Aster is being uninstalled: the maker's limits, when an Aster that was ended could not give them back.
    pub(crate) fn leave(data: &Path) {
        let Some(board) = board().filter(|board| *board != Board::Programs) else { return };
        let file = data.join("power-limit.json");
        let Ok(mut note) = read_note(&file, kind(board)) else { return };
        let Some(applied) = note.applied else { return };
        let Some(ours) = undo(board, &applied, PATIENCE, || {}) else { return };
        note.applied = None;
        if !ours && applied.written.is_some() { note.chosen = None; }
        if note.chosen.is_none() { let _ = std::fs::remove_file(&file); }
        else if let Ok(bytes) = serde_json::to_vec(&note) { let _ = write_whole(&file, &bytes); }
    }

    impl Work {
        /// On the disk before the device is told, also if the power goes a moment later.
        fn save(&self) -> bool {
            let saved = if self.note.chosen.is_none() && self.note.applied.is_none() {
                match std::fs::remove_file(&self.file) {
                    Err(error) if error.kind() != std::io::ErrorKind::NotFound => Err(error),
                    _ => Ok(()),
                }
            } else {
                serde_json::to_vec(&self.note).map_err(std::io::Error::from).and_then(|bytes| write_whole(&self.file, &bytes))
            };
            if let Err(error) = &saved { crate::log::warn(&format!("handheld: the power limit could not be written down ({error})")); }
            saved.is_ok()
        }

        fn apply(&mut self, watts: u32) -> Option<Reading> {
            let now = device(self.board, Order::Read, PATIENCE)?;
            let limit = now.limit?;
            let watts = watts.clamp(limit.min, limit.max);
            let old = self.note.applied;
            // Moving the slider again keeps what the device had before the first move.
            // The custom profile of a Legion Go is Aster's doing: with other numbers in it, the profile before is still the
            // one to go back to.
            let before = old.filter(|applied| held(self.board, &now, applied.mode, applied.written)
                    || (matches!(self.board, Board::Lenovo(_)) && now.mode == Some(lenovo::CUSTOM)))
                .unwrap_or(Applied { mode: now.mode, rails: limit.rails, written: None });
            self.note.applied = Some(Applied { written: None, ..before });
            if !self.save() {
                self.note.applied = old;
                return None;
            }
            let done = device(self.board, Order::Limit(watts), PATIENCE).and_then(|after| Some((after, after.limit?.rails)));
            let Some((after, rails)) = done else {
                crate::log::warn(&format!("handheld: the device did not accept {watts} W"));
                self.give_back("refused", PATIENCE);
                return None;
            };
            self.note.applied = Some(Applied { written: Some(rails), ..before });
            self.save();
            crate::log::info(&format!("handheld: power limit {watts} W, was {:?} in profile {:?}, now {rails:?}", before.rails, before.mode));
            Some(after)
        }

        fn give_back(&mut self, why: &str, patience: Duration) {
            let Some(applied) = self.note.applied else { return };
            // What the device did not take back stays written down: the next start tries again.
            let back = undo(self.board, &applied, patience, || {
                self.note.applied = Some(Applied { written: None, ..applied });
                self.save();
            });
            let Some(ours) = back else { return crate::log::warn(&format!("handheld: the maker's limits are not back yet ({why})")) };
            // Changed by the person or by the maker's program: the next start must not write over it. Not when it is the
            // charger that changed it, nor when the device refused Aster's before anything was written.
            if !ours && applied.written.is_some() && on_charger() == CHARGER.load(Ordering::Acquire) { self.note.chosen = None; }
            self.note.applied = None;
            self.save();
            crate::log::info(&format!("handheld: {} ({why})", if ours { "the maker's limits are back" } else { "the limit was changed by something else, left as it is" }));
        }

        /// Something else set the limit: the player's goes back to «Automatic» and nothing is written over it.
        fn step_aside(&mut self, now: &Reading) -> bool {
            let Some(applied) = self.note.applied else { return false };
            if applied.written.is_none() || !known(self.board, now, applied.written) || held(self.board, now, applied.mode, applied.written) { return false; }
            // The firmware changes it with the charger, and Aster is about to answer to that.
            if on_charger() != CHARGER.load(Ordering::Acquire) { return false; }
            self.note.applied = None;
            self.note.chosen = None;
            self.save();
            crate::log::info("handheld: another program changed the power limit, Aster's is automatic again");
            true
        }

        fn status(&self, now: &Reading) -> Status {
            Status {
                power: now.limit.map(|limit| Power { min: limit.min, max: limit.max,
                    watts: self.note.applied.and(self.note.chosen).map(|watts| watts.clamp(limit.min, limit.max)) }),
                charge: now.charge,
            }
        }
    }

    /// Tells every open panel to read again.
    fn announce(app: &AppHandle) { let _ = app.emit("aster:handheld", ()); }

    /// Two looks after a change, then nothing more runs. The maker's service may put its own limit back.
    fn look_again() {
        let change = CHANGE.fetch_add(1, Ordering::AcqRel) + 1;
        let _ = std::thread::Builder::new().name("handheld-limit".into()).spawn(move || {
            for wait in [2, 8] {
                std::thread::sleep(Duration::from_secs(wait));
                let mut guard = lock();
                if CHANGE.load(Ordering::Acquire) != change { return; }
                let Some(work) = guard.as_mut() else { return };
                let Some(now) = device(work.board, Order::Read, PATIENCE) else { continue };
                if work.step_aside(&now) { return announce(&work.app); }
            }
        });
    }

    pub(super) fn here() -> bool { matches!(board(), Some(Board::Asus(..) | Board::Lenovo(_))) }

    pub(super) fn status() -> Option<Status> {
        let mut guard = lock();
        let work = guard.as_mut()?;
        let recent = last().filter(|(at, _)| matches!(work.board, Board::Lenovo(_)) && at.elapsed() < READING_AGE);
        let now = match recent { Some((_, reading)) => reading, None => device(work.board, Order::Read, PATIENCE) };
        static NOTED: AtomicBool = AtomicBool::new(false);
        if !NOTED.swap(true, Ordering::AcqRel) { crate::log::info(&format!("handheld: the device answers {now:?}")); }
        // A device that did not answer has no rows this time; the next opening asks again.
        let Some(now) = now else { return Some(Status { power: None, charge: None }) };
        work.step_aside(&now);
        Some(work.status(&now))
    }

    pub(super) fn set_limit(watts: Option<u32>) -> Option<Status> {
        let mut guard = lock();
        let work = guard.as_mut()?;
        CHANGE.fetch_add(1, Ordering::AcqRel);
        let earlier = std::mem::replace(&mut work.note.chosen, watts);
        let now = match watts {
            Some(watts) => work.apply(watts),
            None => {
                work.give_back("chosen by the player", PATIENCE);
                work.save();
                // Still limited: the player must not read «Automatic» as done.
                if work.note.applied.is_some() { None } else { device(work.board, Order::Read, PATIENCE) }
            }
        };
        if now.is_none() && watts.is_some() {
            // Refused before anything was written: the earlier limit is still the one at work.
            work.note.chosen = earlier.filter(|_| work.note.applied.is_some_and(|applied| applied.written.is_some()));
            work.save();
        }
        let status = now.map(|now| work.status(&now));
        let app = work.app.clone();
        drop(guard);
        if status.is_some() && watts.is_some() { look_again(); }
        announce(&app);
        status
    }

    pub(super) fn set_charge(on: bool) -> Option<Status> {
        let mut guard = lock();
        let work = guard.as_mut()?;
        let now = device(work.board, Order::Charge(on), PATIENCE);
        crate::log::info(&format!("handheld: battery protection on={on}, accepted={}", now.is_some()));
        let status = now.map(|now| work.status(&now));
        announce(&work.app);
        status
    }

    /// The player's limit again: at the start, after a sleep, with the charger plugged or unplugged. True when there is
    /// nothing left to do.
    fn resume(why: &str) -> bool {
        let mut guard = lock();
        let Some(work) = guard.as_mut() else { return true };
        let Some(watts) = work.note.chosen else {
            work.give_back(why, PATIENCE);
            return work.note.applied.is_none();
        };
        let applied = work.apply(watts).is_some();
        crate::log::info(&format!("handheld: the player's {watts} W again, accepted={applied} ({why})"));
        let app = work.app.clone();
        drop(guard);
        if applied { look_again(); }
        announce(&app);
        applied
    }

    fn resume_later(wait: Duration, why: &'static str) {
        // Right after the sign-in or a sleep the device may not answer yet.
        let _ = std::thread::Builder::new().name("handheld-limit".into()).spawn(move || for wait in [wait, Duration::from_secs(5), Duration::from_secs(15)] {
            std::thread::sleep(wait);
            if resume(why) { return; }
        });
    }

    pub(crate) fn start(app: &AppHandle) {
        let Some(board) = board() else { return };
        crate::log::info(&format!("handheld: {board:?}"));
        if board == Board::Programs { return; }
        let Some(state) = app.try_state::<AppState>() else { return };
        let file = state.dir().join("power-limit.json");
        let note = match read_note(&file, kind(board)) {
            Ok(note) => note,
            // Written over, it could take away the only word of what the device had before.
            Err(error) => return crate::log::warn(&format!("handheld: the power limit written down cannot be read, left alone this time ({error})")),
        };
        let waiting = note.chosen.is_some() || note.applied.is_some();
        *lock() = Some(Work { app: app.clone(), file, board, note });
        follow_charger();
        if waiting { resume_later(Duration::ZERO, "Aster started"); }
    }

    pub(crate) fn stop() {
        if !here() { return; }
        CHANGE.fetch_add(1, Ordering::AcqRel);
        let asked = Instant::now();
        // Closing never waits for a device that takes its time: what is written down is undone at the next start.
        let mut guard = loop {
            match WORK.try_lock() {
                Ok(guard) => break guard,
                Err(std::sync::TryLockError::Poisoned(error)) => break error.into_inner(),
                Err(std::sync::TryLockError::WouldBlock) if asked.elapsed() < Duration::from_secs(3) => std::thread::sleep(Duration::from_millis(50)),
                Err(_) => return crate::log::warn("handheld: closing while the limit is being changed, the next start gives it back"),
            }
        };
        // Taken away: nothing is changed any more after the maker's limits went back.
        if let Some(mut work) = guard.take() { work.give_back("Aster is closing", Duration::from_secs(3)); }
    }

    /// Windows gives a program two seconds here: enough for ASUS' device, not for the elevated task. A Legion Go keeps
    /// its limit through the sleep.
    pub(crate) fn sleeping() {
        if !matches!(board(), Some(Board::Asus(..))) { return; }
        CHANGE.fetch_add(1, Ordering::AcqRel);
        if let Some(work) = lock().as_mut() { work.give_back("the PC is going to sleep", PATIENCE); }
    }

    pub(crate) fn woke() {
        if here() { resume_later(Duration::from_secs(3), "after a sleep"); }
    }

    /// The most the device takes changes with the charger. Windows says when: nothing here looks at a clock.
    fn follow_charger() {
        use windows_sys::Win32::System::Power::{PowerSettingRegisterNotification, DEVICE_NOTIFY_SUBSCRIBE_PARAMETERS};
        use windows_sys::Win32::UI::WindowsAndMessaging::DEVICE_NOTIFY_CALLBACK;
        const POWER_SOURCE: windows_sys::core::GUID = windows_sys::core::GUID::from_u128(0x5d3e9a59_e9d5_4b00_a6bd_ff34ff516548);
        CHARGER.store(on_charger(), Ordering::Release);
        // Windows reads this for as long as it reports to Aster: until Aster closes.
        let report: *mut DEVICE_NOTIFY_SUBSCRIBE_PARAMETERS =
            Box::leak(Box::new(DEVICE_NOTIFY_SUBSCRIBE_PARAMETERS { Callback: Some(charger_changed), Context: std::ptr::null_mut() }));
        let mut registration = std::ptr::null_mut();
        let error = unsafe { PowerSettingRegisterNotification(&POWER_SOURCE, DEVICE_NOTIFY_CALLBACK, report.cast(), &mut registration) };
        if error != 0 { crate::log::warn(&format!("handheld: the charger is not followed (error {error})")); }
    }

    unsafe extern "system" fn charger_changed(_: *const core::ffi::c_void, _: u32, _: *const core::ffi::c_void) -> u32 {
        // Windows waits for this to return, and reports once at the registration too.
        let _ = std::thread::Builder::new().name("handheld-limit".into()).spawn(|| {
            std::thread::sleep(Duration::from_millis(1500));
            let charger = on_charger();
            if CHARGER.swap(charger, Ordering::AcqRel) == charger { return; }
            *last() = None;
            let guard = lock();
            let Some(work) = guard.as_ref() else { return };
            if work.note.applied.is_none() { return announce(&work.app); }
            drop(guard);
            resume(if charger { "the charger was plugged in" } else { "the charger was unplugged" });
        });
        0
    }

    #[cfg(test)]
    mod tests {
        use super::*;
        use super::super::{board_of, Limit};

        fn ally() -> Board { board_of("ASUSTeK COMPUTER INC.", "ROG Ally RC71L_RC71L", "ASUSTeK COMPUTER INC.", "RC71L").unwrap() }
        fn legion() -> Board { board_of("LENOVO", "83E1", "LENOVO", "LNVNB161216").unwrap() }
        fn reading(mode: Option<u32>, rails: [u32; 3]) -> Reading { Reading { mode, limit: Some(Limit { min: 7, max: 25, rails }), charge: None } }

        #[test]
        fn a_limit_changed_by_something_else_is_not_asters() {
            let held = |board, now: &Reading, written| held(board, now, Some(0), written);
            assert!(held(ally(), &reading(Some(0), [10, 15, 15]), Some([10, 15, 15])));
            assert!(!held(ally(), &reading(Some(0), [18, 25, 30]), Some([10, 15, 15])));
            // An Ally that does not tell its numbers: the profile says whether something else changed them.
            assert!(held(ally(), &reading(Some(0), [0; 3]), Some([0; 3])));
            assert!(!held(ally(), &reading(Some(1), [0; 3]), Some([0; 3])));
            assert!(!held(legion(), &reading(Some(lenovo::CUSTOM), [0; 3]), Some([10; 3])));
            // Ended in the middle of a write: it is put back whatever it reads.
            assert!(held(ally(), &reading(Some(0), [10, 25, 30]), None));
            // On a Legion Go the numbers are still there after somebody chose another profile.
            assert!(held(legion(), &reading(Some(lenovo::CUSTOM), [10; 3]), Some([10; 3])));
            assert!(!held(legion(), &reading(Some(2), [10; 3]), Some([10; 3])));
            assert!(!held(legion(), &reading(Some(2), [10; 3]), None));
        }

        #[test]
        fn a_device_that_did_not_answer_changed_nothing() {
            let silent = Reading { mode: None, limit: None, charge: None };
            assert!(!known(ally(), &silent, Some([10, 15, 15])) && !known(legion(), &silent, None));
            assert!(known(ally(), &reading(None, [18, 25, 30]), Some([10, 15, 15])));
            // Another profile says enough on a Legion Go; no profile, or a number missing in Aster's, does not.
            assert!(known(legion(), &reading(Some(2), [0; 3]), Some([10; 3])));
            assert!(!known(legion(), &reading(None, [10; 3]), Some([10; 3])));
            assert!(!known(legion(), &reading(Some(lenovo::CUSTOM), [10, 0, 10]), Some([10; 3])));
            assert!(known(legion(), &reading(Some(lenovo::CUSTOM), [10, 0, 10]), None));
        }

        #[test]
        fn the_device_goes_back_to_what_it_had() {
            let before = |mode, rails| Applied { mode, rails, written: None };
            assert_eq!(way_back(ally(), &before(Some(1), [18, 25, 30])), Order::Mode(1));
            // A manual profile brings no limits of its own.
            assert_eq!(way_back(ally(), &before(Some(4), [18, 25, 30])), Order::Rails([18, 25, 30]));
            assert_eq!(way_back(ally(), &before(None, [18, 25, 30])), Order::Rails([18, 25, 30]));
            assert_eq!(way_back(ally(), &before(None, [0; 3])), Order::Mode(0));
            assert_eq!(way_back(legion(), &before(Some(3), [0; 3])), Order::Mode(3));
            assert_eq!(way_back(legion(), &before(Some(lenovo::CUSTOM), [20, 25, 30])), Order::Rails([20, 25, 30]));
            // Never a zero, never the profile these models do not support.
            assert_eq!(way_back(legion(), &before(Some(lenovo::CUSTOM), [0, 25, 30])), Order::Mode(2));
            assert_eq!(way_back(legion(), &before(Some(0xE0), [20, 25, 30])), Order::Mode(2));
        }

        #[test]
        fn only_a_note_that_is_not_there_is_an_empty_one() {
            let dir = std::env::temp_dir().join(format!("aster-handheld-{}", std::process::id()));
            let _ = std::fs::remove_dir_all(&dir);
            std::fs::create_dir_all(&dir).unwrap();
            let file = dir.join("power-limit.json");
            let empty = Note { device: "asus".into(), ..Default::default() };
            assert_eq!(read_note(&file, "asus").unwrap(), empty);
            let note = Note { chosen: Some(15), applied: Some(Applied { mode: Some(1), rails: [18, 25, 30], written: Some([15; 3]) }), ..empty.clone() };
            write_whole(&file, &serde_json::to_vec(&note).unwrap()).unwrap();
            assert_eq!(read_note(&file, "asus").unwrap(), note);
            // Another device's, or a damaged one.
            assert_eq!(read_note(&file, "lenovo").unwrap().applied, None);
            std::fs::write(&file, b"{\"device\":\"asus\",\"cho").unwrap();
            assert_eq!(read_note(&file, "asus").unwrap(), empty);
            // There, and not readable.
            std::fs::remove_file(&file).unwrap();
            std::fs::create_dir(&file).unwrap();
            assert!(read_note(&file, "asus").is_err());
            std::fs::remove_dir_all(&dir).unwrap();
        }

        #[test]
        fn nothing_answers_before_the_start() {
            // No test calls `start`: without it there is no device to reach, on any PC.
            assert!(status().is_none() && set_limit(Some(15)).is_none() && set_limit(None).is_none() && set_charge(true).is_none());
            sleeping();
            woke();
            stop();
        }
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn only_a_handheld_is_one() {
        const ASUS: &str = "ASUSTeK COMPUTER INC.";
        // Desktop boards by the makers of handhelds.
        for (maker, product, board_maker, board) in [("ASUS", "System Product Name", ASUS, "PRIME B650M-A WIFI II"),
            (ASUS, "ROG Zephyrus G14 GA402RJ", ASUS, "GA402RJ"), ("Micro-Star International Co., Ltd.", "MS-7E26", "Micro-Star International Co., Ltd.", "MAG B650 TOMAHAWK"),
            ("LENOVO", "83DE", "LENOVO", "LNVNB161216"), ("ZOTAC", "ZBOX-EN374070C", "ZOTAC", "ZBOX"), ("", "", "", "")] {
            assert_eq!(board_of(maker, product, board_maker, board), None, "{product}");
        }
        let watts = |board: &str| match board_of(ASUS, "", ASUS, board) { Some(Board::Asus(limits, boost)) => Some((limits, boost)), _ => None };
        assert_eq!(watts("RC71L"), Some((Limits { min: 7, battery: 25, charger: 30 }, [15, 15])));
        assert_eq!(watts("RC72LA"), watts("RC71L"));
        assert_eq!(watts("RC73XA"), Some((Limits { min: 7, battery: 25, charger: 35 }, [14, 19])));
        assert_eq!(watts("RC74XA"), watts("RC73XA"));
        assert_eq!(watts("RC73YA"), Some((Limits { min: 7, battery: 20, charger: 20 }, [14, 19])));
        // The code is in the name of the PC too. One nobody has measured yet has its program only.
        assert_eq!(board_of(ASUS, "ROG Xbox Ally RC73YA_RC73YA", "", ""), board_of(ASUS, "", ASUS, "RC73YA"));
        assert_eq!(board_of(ASUS, "", ASUS, "RC75XA"), Some(Board::Programs));
        for product in ["83E1", "83L3", "83N6", "83Q2", "83Q3", "83N0", "83N1"] { assert!(matches!(board_of("LENOVO", product, "LENOVO", ""), Some(Board::Lenovo(_))), "{product}"); }
        for (maker, product) in [("Micro-Star International Co., Ltd.", "Claw 8 AI+ A2VM"), ("AYANEO", "AYANEO 2S"), ("GPD", "G1618-04"),
            ("ONE-NETBOOK", "ONEXPLAYER X1 A"), ("AOKZOE", "AOKZOE A1 Pro"), ("ZOTAC", "ZOTAC GAMING ZONE")] {
            assert_eq!(board_of(maker, product, maker, ""), Some(Board::Programs), "{product}");
        }
        assert_eq!(board_of("PC Partner Limited", "", "PC Partner Limited", "G0A1W"), Some(Board::Programs));
    }

    #[test]
    fn the_range_of_every_model_makes_sense() {
        for (maker, product, board) in [("ASUS", "", "RC71L"), ("ASUS", "", "RC72LA"), ("ASUS", "", "RC73XA"), ("ASUS", "", "RC73YA"), ("LENOVO", "83E1", ""), ("LENOVO", "83L3", ""), ("LENOVO", "83N0", "")] {
            let Some(Board::Asus(limits, _) | Board::Lenovo(limits)) = board_of(maker, product, maker, board) else { panic!("{product}{board}") };
            assert!(limits.min >= 5 && limits.min < limits.battery && limits.battery <= limits.charger && limits.charger <= 40);
        }
    }

    #[test]
    fn a_makers_program_is_known_by_its_whole_name() {
        for name in ["Armoury Crate", "Armoury Crate SE", " armoury crate se ", "Legion Space", "MSI Center M", "AYASpace", "OneXConsole", "One Launcher", "Handheld Companion"] {
            assert!(named_as_maker_app(name), "{name}");
        }
        for name in ["Armoury Cratex", "MSI Center", "MSI Center Master", "Legion", "Lenovo Legion Space", ""] { assert!(!named_as_maker_app(name), "{name}"); }
    }
}
