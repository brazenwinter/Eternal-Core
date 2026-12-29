//! A real Wii Remote through a Mayflash DolphinBar in mode 4 (Vonn's LEGO Wii Remote, 19 Dec 2026).
//! In mode 4 the bar passes the remote through as a HID device (Nintendo's 057E:0306, or 0330 for
//! the newer remote), the way Dolphin wants it. Core reads the remote's own reports for moving
//! around: D-pad, A, B, Home, plus and minus, and lights player light 1.
//!
//! Dolphin first: both programs would send the remote commands (lights, report mode) and fight, so
//! Core lets go the moment Dolphin starts and takes the remote back once Dolphin has closed. Core
//! never holds it while Dolphin runs.
//!
//! Core 1.4.0: one owner. SDL is told to leave Wii Remotes alone (guide.rs), so this reader is the only
//! program in Core talking to the remote: no double presses, no fight over the report mode, and turning
//! "Use the Wii Remote in Core" off really stops everything. With the pointer on, the IR camera is switched
//! on (report 0x33, WiiBrew's "Extended" IR mode): the two dots of a sensor bar or DolphinBar move Windows'
//! own pointer over Core, so tiles light up under it, and A clicks where it points while the dots are seen.
//! Motion stays off.
//!
//! Core 2.4.0 (the 2.3.0 tour: "4 Wii Remotes from the Dolphin bar"): the bar always shows Windows four HID devices, one per
//! slot, remote or not. Core now asks each slot whether a remote answers (a status request; an empty slot never replies),
//! reads every remote that does (his LEGO remote and the red one with its Nunchuk), lights each one's player light by
//! its slot, and lists one row per remote that's on. A remote that goes quiet is asked again; one that doesn't answer is
//! gone from the list within five seconds (`Liveness`).
//!
//! Core 3.0.0 (item 17 and the Nunchuk): a Wii game that plays with the real remote first asks this reader which remotes are
//! on and whether each has a Nunchuk (`remotes_now`), then has it let go of every remote before Dolphin is started
//! (`hand_over_to_dolphin`), instead of up to a second after Dolphin appears. Dolphin then owns the remote, its pointer,
//! motion, rumble and Nunchuk, until it closes. With reading off in Settings, the bar is asked once at the launch.
//!
//! Report layout from WiiBrew (Wiimote/Protocol): output 0x11 player lights, 0x12 report mode,
//! 0x15 status request; input 0x20 status, 0x30..0x37 data, all with the core buttons in bytes 1-2.
//!
//! Core 3.0.0 (Mark III plan, "LEGO Wii Remote" and "Your Nunchuk"): a Nunchuk in a remote moves Core's menus (its stick is the
//! left stick, C is L1, Z is R1; the reading and the shared "is a Nunchuk in" answer are in `wiimote_ext.rs`), and a remote in
//! his hand gives a small buzz when Core's menus give a haptic tick. Its presses ride above the remote's own 16 bits, so letting
//! go of a slot (Dolphin starting, the remote turned off) lets go of the Nunchuk's too.

use serde::Serialize;
use std::sync::atomic::{AtomicBool, AtomicU32, Ordering};
use std::sync::Mutex;

#[derive(Clone, Copy, PartialEq, Eq, Serialize)]
#[serde(rename_all = "camelCase")]
pub enum Status {
    /// Turned off in Settings › Controllers.
    Off,
    /// Looking for a remote on a DolphinBar in mode 4.
    Searching,
    /// Core has the remote.
    Connected,
    /// Dolphin is running, so the remote is Dolphin's.
    Dolphin,
}

static ENABLED: AtomicBool = AtomicBool::new(false);
static POINTER: AtomicBool = AtomicBool::new(true);
/// The pointer switch changed while a remote is held: its report mode is set again.
/// Core 3.4.0 (code check N0276): a count, so every remote's reader sees a change of the pointer setting, not only the first.
static POINTER_CHANGED: AtomicU32 = AtomicU32::new(0);
static STARTED: AtomicBool = AtomicBool::new(false);
static STATUS: Mutex<Status> = Mutex::new(Status::Off);
/// Core 2.4.0: the remotes Core holds now, one per answering slot of the bar.
static REMOTES: Mutex<Vec<RemoteInfo>> = Mutex::new(Vec::new());

/// Core 3.0.0: set just before a Wii game starts with the real remote, so every reader lets go at once and the watcher
/// asks no slot until Dolphin has started (then the Dolphin process check takes over) or the launch is long gone.
static HANDOVER: Mutex<Option<std::time::Instant>> = Mutex::new(None);
const HANDOVER_FOR: std::time::Duration = std::time::Duration::from_secs(30);

#[cfg_attr(not(windows), allow(dead_code))]
fn handing_over() -> bool {
    HANDOVER.lock().map(|at| at.is_some_and(|at| at.elapsed() < HANDOVER_FOR)).unwrap_or(false)
}

/// The remotes on the bar now, with their Nunchuks: what the reader holds, or, with reading off, one question to each
/// slot (an empty slot never answers). Empty while Dolphin already runs.
pub fn remotes_now() -> Vec<RemoteInfo> {
    let status = *STATUS.lock().unwrap_or_else(|e| e.into_inner());
    match status {
        Status::Connected | Status::Searching if ENABLED.load(Ordering::SeqCst) => REMOTES.lock().map(|r| r.clone()).unwrap_or_default(),
        Status::Dolphin => Vec::new(),
        _ => platform::probe(),
    }
}

/// Before Dolphin starts with the real remote: every reader lets go now (each checks between reads, at most 100 ms
/// apart), and this waits for them, up to 800 ms. Nothing is asked of the remotes again until Dolphin has closed.
pub fn hand_over_to_dolphin() {
    if let Ok(mut at) = HANDOVER.lock() { *at = Some(std::time::Instant::now()); }
    let deadline = std::time::Instant::now() + std::time::Duration::from_millis(800);
    while std::time::Instant::now() < deadline {
        if REMOTES.lock().map(|r| r.is_empty()).unwrap_or(true) { break; }
        std::thread::sleep(std::time::Duration::from_millis(25));
    }
    let left = REMOTES.lock().map(|r| r.len()).unwrap_or(0);
    crate::log::info(&format!("[core:wii] handed the remote to Dolphin{}", if left == 0 { String::new() } else { format!(" ({left} still letting go)") }));
}

/// One remote on the bar: its slot (1 to 4), its battery (0 to 100, from its last status report) and whether a
/// Nunchuk (or another extension) is plugged in.
#[derive(Clone, Debug, PartialEq, Eq, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct RemoteInfo { pub slot: u8, pub battery: Option<u8>, pub nunchuk: bool }

/// What the frontend polls (Settings › Controllers): the reader's state and one entry per remote that's on.
#[derive(Clone, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct State { pub status: Status, pub remotes: Vec<RemoteInfo> }

pub fn state() -> State {
    State { status: *STATUS.lock().unwrap_or_else(|e| e.into_inner()), remotes: REMOTES.lock().map(|r| r.clone()).unwrap_or_default() }
}
fn set_status(next: Status) { *STATUS.lock().unwrap_or_else(|e| e.into_inner()) = next; }

/// A status report (0x20: buttons, flags, two reserved bytes, battery): the battery as a percentage (full is about
/// 0xC8, WiiBrew) and whether an extension such as the Nunchuk is in (flag 0x02).
fn status_info(report: &[u8]) -> Option<(u8, bool)> {
    if report.first() != Some(&0x20) || report.len() < 7 { return None; }
    let battery = (u32::from(report[6]) * 100 / 0xc8).min(100) as u8;
    Some((battery, report[3] & 0x02 != 0))
}

/// The bar's slots, in a steady order: its four HID devices sorted by path; the slot is the place in that order, from 1.
fn slots_in_order(mut paths: Vec<String>) -> Vec<(u8, String)> {
    paths.sort_by_key(|path| path.to_ascii_lowercase());
    paths.into_iter().take(4).enumerate().map(|(index, path)| (index as u8 + 1, path)).collect()
}

/// The player light for a slot: 1 to 4 left to right (output report 0x11, the high nibble).
fn slot_light(slot: u8) -> u8 { 0x10 << (slot.clamp(1, 4) - 1) }

/// Whether a held remote is still on. Remotes report only when something changes, so silence alone means nothing: after
/// `QUIET` without a report the remote is asked for its status, once more after `RETRY`, and it counts as gone when
/// neither ask is answered within `GIVE_UP` of the first. Worst case QUIET + GIVE_UP = 3.5 s, inside the 5 s promised.
#[derive(Debug)]
struct Liveness { heard: std::time::Instant, asked: Option<std::time::Instant>, asked_again: bool }

#[derive(Debug, PartialEq, Eq)]
enum Check { Fine, Ask, Gone }

impl Liveness {
    const QUIET: std::time::Duration = std::time::Duration::from_millis(2000);
    const RETRY: std::time::Duration = std::time::Duration::from_millis(700);
    const GIVE_UP: std::time::Duration = std::time::Duration::from_millis(1500);

    fn new(now: std::time::Instant) -> Self { Self { heard: now, asked: None, asked_again: false } }
    fn heard(&mut self, now: std::time::Instant) { *self = Self::new(now); }
    fn check(&mut self, now: std::time::Instant) -> Check {
        match self.asked {
            None if now.duration_since(self.heard) >= Self::QUIET => { self.asked = Some(now); Check::Ask }
            None => Check::Fine,
            Some(at) if now.duration_since(at) >= Self::GIVE_UP => Check::Gone,
            Some(at) if !self.asked_again && now.duration_since(at) >= Self::RETRY => { self.asked_again = true; Check::Ask }
            Some(_) => Check::Fine,
        }
    }
}

/// What the frontend gets for each button: one of Aster's input actions, pressed or released.
#[derive(Clone, Serialize)]
pub struct Press {
    pub action: &'static str,
    pub pressed: bool,
    /// Core 3.0.0: the press came from the Nunchuk (Check a controller tells its stick from the D-pad by this).
    #[serde(skip_serializing_if = "std::ops::Not::not")]
    pub nunchuk: bool,
}

const VENDOR: u16 = 0x057e;
const PRODUCTS: [u16; 2] = [0x0306, 0x0330];

/// (byte, bit, action): byte 1 holds the D-pad and plus, byte 2 the rest (WiiBrew, "Core Buttons").
/// Core 2.3.0 (the controls map): 1 is X (options) and 2 is Y (search; held, Jarvis), so a Wii Remote alone reaches
/// every meaning; minus is View (tap Orbit, hold Home on this remote, src/eternal/devices/wiimote.ts).
const BUTTONS: [(usize, u8, &str); 11] = [
    (1, 0x08, "up"), (1, 0x04, "down"), (1, 0x01, "left"), (1, 0x02, "right"), (1, 0x10, "menu"),
    (2, 0x08, "a"), (2, 0x04, "b"), (2, 0x10, "view"), (2, 0x80, "home"), (2, 0x02, "x"), (2, 0x01, "y"),
];

/// Core 3.4.0: minus and plus held together, timed (2 s, then once until both are let go).
#[derive(Default)]
#[cfg_attr(not(windows), allow(dead_code))]
struct Combo { since: Option<std::time::Instant>, fired: bool }

/// Plus is bit 0x10 of the first button byte, minus 0x10 of the second.
const PLUS_MINUS: u16 = 0x10 | (0x10 << 8);
const COMBO_HOLD: std::time::Duration = std::time::Duration::from_secs(2);

impl Combo {
    /// True once, when both have been held for 2 s.
    #[cfg_attr(not(windows), allow(dead_code))]
    fn step(&mut self, state: u16, now: std::time::Instant) -> bool {
        if state & PLUS_MINUS != PLUS_MINUS { self.since = None; self.fired = false; return false; }
        let since = *self.since.get_or_insert(now);
        if self.fired || now.duration_since(since) < COMBO_HOLD { return false; }
        self.fired = true;
        true
    }
}

/// The core buttons of an input report, for every report that carries them.
fn buttons(report: &[u8]) -> Option<u16> {
    let id = *report.first()?;
    let carries = matches!(id, 0x20..=0x22 | 0x30..=0x37 | 0x3e | 0x3f);
    (carries && report.len() >= 3).then(|| u16::from(report[1] & 0x1f) | (u16::from(report[2] & 0x9f) << 8))
}

fn pressed(state: u16, byte: usize, bit: u8) -> bool {
    let value = if byte == 1 { state as u8 } else { (state >> 8) as u8 };
    value & bit != 0
}

fn changes(before: u32, after: u32) -> Vec<Press> {
    let (core_before, core_after) = (before as u16, after as u16);
    let mut out: Vec<Press> = BUTTONS.iter().filter_map(|&(byte, bit, action)| {
        let (was, now) = (pressed(core_before, byte, bit), pressed(core_after, byte, bit));
        (was != now).then_some(Press { action, pressed: now, nunchuk: false })
    }).collect();
    // Core 3.0.0: the Nunchuk's stick and C and Z (wiimote_ext.rs).
    out.extend(super::wiimote_ext::changes(before, after).into_iter().map(|(action, pressed)| Press { action, pressed, nunchuk: true }));
    out
}

/// A HID interface path names its device: `\\?\hid#vid_057e&pid_0306#...`.
fn path_ids(path: &str) -> Option<(u16, u16)> {
    let lower = path.to_ascii_lowercase();
    let id = |key: &str| lower.find(key).and_then(|at| lower.get(at + key.len()..at + key.len() + 4))
        .and_then(|hex| u16::from_str_radix(hex, 16).ok());
    id("vid_").zip(id("pid_"))
}

fn is_remote_path(path: &str) -> bool {
    path_ids(path).is_some_and(|(vendor, product)| vendor == VENDOR && PRODUCTS.contains(&product))
}

/// Turns the IR pointer on or off (Settings › Controllers › Wii Remote).
pub fn set_pointer(enabled: bool) {
    if POINTER.swap(enabled, Ordering::SeqCst) != enabled { POINTER_CHANGED.fetch_add(1, Ordering::SeqCst); }
}

/// The IR camera's dots in an extended report (0x33, bytes 6..18): up to four (x 0..1023, y 0..767). Core 3.0.0: with a
/// Nunchuk in, the remote sends 0x37, whose dots are in the basic layout (wiimote_ext.rs).
fn ir_dots(report: &[u8]) -> Vec<(u16, u16)> {
    if report.first() == Some(&0x37) { return super::wiimote_ext::basic_ir_dots(report); }
    if report.first() != Some(&0x33) || report.len() < 18 { return Vec::new(); }
    report[6..18].chunks_exact(3).filter(|dot| dot != &[0xff, 0xff, 0xff]).map(|dot| {
        let x = u16::from(dot[0]) | (u16::from((dot[2] >> 4) & 0x03) << 8);
        let y = u16::from(dot[1]) | (u16::from((dot[2] >> 6) & 0x03) << 8);
        (x, y)
    }).filter(|&(x, y)| x < 1024 && y < 768).collect()
}

/// Where the remote points, 0..1 across and down the screen: the middle of the two dots farthest apart
/// (the bar's two ends), mirrored, since the camera sees the bar from the other side. None without two dots.
fn aim(dots: &[(u16, u16)]) -> Option<(f32, f32)> {
    if dots.len() < 2 { return None; }
    let mut best = (0usize, 1usize, 0i32);
    for a in 0..dots.len() {
        for b in a + 1..dots.len() {
            let (dx, dy) = (i32::from(dots[a].0) - i32::from(dots[b].0), i32::from(dots[a].1) - i32::from(dots[b].1));
            let distance = dx * dx + dy * dy;
            if distance > best.2 { best = (a, b, distance); }
        }
    }
    let (a, b) = (dots[best.0], dots[best.1]);
    let x = (f32::from(a.0) + f32::from(b.0)) / 2.0 / 1023.0;
    let y = (f32::from(a.1) + f32::from(b.1)) / 2.0 / 767.0;
    // The middle of the camera's view is the middle of the screen; a little margin reaches the edges.
    let stretch = |value: f32| ((value - 0.5) * 1.25 + 0.5).clamp(0.0, 1.0);
    Some((stretch(1.0 - x), stretch(y)))
}

/// Turns reading on or off; the reader thread starts with the first call that turns it on.
pub fn set_enabled(app: &tauri::AppHandle, enabled: bool) {
    ENABLED.store(enabled, Ordering::SeqCst);
    if !enabled { return; }
    if STARTED.swap(true, Ordering::SeqCst) { return; }
    let app = app.clone();
    std::thread::Builder::new().name("core-wiimote".into()).spawn(move || platform::run(app)).ok();
}

#[cfg(windows)]
mod platform {
    use super::*;
    use std::ffi::c_void;
    use std::time::{Duration, Instant};
    use tauri::Emitter;
    use windows_sys::core::GUID;
    use windows_sys::Win32::Devices::DeviceAndDriverInstallation::{
        CM_Get_Device_Interface_List_SizeW, CM_Get_Device_Interface_ListW, CM_GET_DEVICE_INTERFACE_LIST_PRESENT,
    };
    use windows_sys::Win32::Foundation::{CloseHandle, GetLastError, ERROR_IO_PENDING, GENERIC_READ, GENERIC_WRITE, HANDLE, INVALID_HANDLE_VALUE, WAIT_OBJECT_0};
    use windows_sys::Win32::Storage::FileSystem::{CreateFileW, ReadFile, WriteFile, FILE_FLAG_OVERLAPPED, FILE_SHARE_READ, FILE_SHARE_WRITE, OPEN_EXISTING};
    use windows_sys::Win32::System::IO::{CancelIoEx, GetOverlappedResult, OVERLAPPED};
    use windows_sys::Win32::System::Threading::{CreateEventW, WaitForSingleObject};

    /// GUID_DEVINTERFACE_HID.
    const HID: GUID = GUID { data1: 0x4d1e55b2, data2: 0xf16f, data3: 0x11cf, data4: [0x88, 0xcb, 0x00, 0x11, 0x11, 0x00, 0x00, 0x30] };
    /// The DolphinBar's output report size: the report id and 21 bytes (Dolphin pads writes to it).
    const OUTPUT: usize = 22;

    #[link(name = "hid")]
    extern "system" {
        fn HidD_SetOutputReport(device: HANDLE, buffer: *const c_void, length: u32) -> u8;
    }

    /// Every HID interface of a Wii Remote: the DolphinBar's four slots in mode 4, empty or not.
    fn remote_paths() -> Vec<String> {
        let mut size = 0u32;
        unsafe {
            if CM_Get_Device_Interface_List_SizeW(&mut size, &HID, std::ptr::null(), CM_GET_DEVICE_INTERFACE_LIST_PRESENT) != 0 || size < 2 || size > 1 << 20 {
                return Vec::new();
            }
            let mut list = vec![0u16; size as usize];
            if CM_Get_Device_Interface_ListW(&HID, std::ptr::null(), list.as_mut_ptr(), size, CM_GET_DEVICE_INTERFACE_LIST_PRESENT) != 0 {
                return Vec::new();
            }
            list.split(|unit| *unit == 0).filter(|path| !path.is_empty())
                .map(String::from_utf16_lossy).filter(|path| is_remote_path(path)).collect()
        }
    }

    /// Core 3.0.0: `extension` is whether something is in the remote's extension port (the Nunchuk), which picks the report.
    struct Remote { handle: HANDLE, event: HANDLE, extension: std::cell::Cell<bool> }
    // Core 2.4.0: each remote gets its own reader thread; the handles move there once and are used by that thread alone.
    unsafe impl Send for Remote {}

    impl Drop for Remote {
        fn drop(&mut self) {
            unsafe {
                CancelIoEx(self.handle, std::ptr::null());
                CloseHandle(self.handle);
                CloseHandle(self.event);
            }
        }
    }

    impl Remote {
        fn open(path: &str) -> Option<Self> { Self::open_with(path, true) }

        /// Core 3.4.0: `write` false opens the slot to read only (listening while Dolphin owns the remote).
        fn open_with(path: &str, write: bool) -> Option<Self> {
            let path: Vec<u16> = path.encode_utf16().chain(std::iter::once(0)).collect();
            let access = if write { GENERIC_READ | GENERIC_WRITE } else { GENERIC_READ };
            unsafe {
                let handle = CreateFileW(path.as_ptr(), access, FILE_SHARE_READ | FILE_SHARE_WRITE,
                    std::ptr::null(), OPEN_EXISTING, FILE_FLAG_OVERLAPPED, std::ptr::null_mut());
                if handle == INVALID_HANDLE_VALUE || handle.is_null() { return None; }
                let event = CreateEventW(std::ptr::null(), 1, 0, std::ptr::null());
                if event.is_null() { CloseHandle(handle); return None; }
                Some(Self { handle, event, extension: std::cell::Cell::new(false) })
            }
        }

        /// Waits for an overlapped transfer; cancels it after `wait`. Ok(None) on a time-out.
        fn finish(&self, overlapped: &mut OVERLAPPED, started: i32, wait: Duration) -> Result<Option<u32>, ()> {
            let mut done = 0u32;
            unsafe {
                if started == 0 {
                    if GetLastError() != ERROR_IO_PENDING { return Err(()); }
                    if WaitForSingleObject(self.event, wait.as_millis() as u32) != WAIT_OBJECT_0 {
                        CancelIoEx(self.handle, overlapped);
                        // Let the cancel land before the buffer goes away.
                        GetOverlappedResult(self.handle, overlapped, &mut done, 1);
                        return Ok(None);
                    }
                }
                if GetOverlappedResult(self.handle, overlapped, &mut done, 0) == 0 { return Err(()); }
            }
            Ok(Some(done))
        }

        fn write(&self, report: &[u8]) -> bool {
            let mut buffer = [0u8; OUTPUT];
            buffer[..report.len()].copy_from_slice(report);
            unsafe {
                let mut overlapped: OVERLAPPED = std::mem::zeroed();
                overlapped.hEvent = self.event;
                let started = WriteFile(self.handle, buffer.as_ptr(), OUTPUT as u32, std::ptr::null_mut(), &mut overlapped);
                if matches!(self.finish(&mut overlapped, started, Duration::from_millis(250)), Ok(Some(_))) { return true; }
                // Some stacks only take output reports through the HID class driver.
                HidD_SetOutputReport(self.handle, buffer.as_ptr().cast(), OUTPUT as u32) != 0
            }
        }

        fn read(&self, wait: Duration) -> Result<Option<Vec<u8>>, ()> {
            let mut buffer = [0u8; 64];
            unsafe {
                let mut overlapped: OVERLAPPED = std::mem::zeroed();
                overlapped.hEvent = self.event;
                let started = ReadFile(self.handle, buffer.as_mut_ptr(), buffer.len() as u32, std::ptr::null_mut(), &mut overlapped);
                Ok(self.finish(&mut overlapped, started, wait)?.map(|count| buffer[..(count as usize).min(buffer.len())].to_vec()))
            }
        }

        /// Its slot's player light, then the report mode: core buttons only (0x30), or with the pointer on, buttons,
        /// motion and the IR camera's dots (0x33), after switching the camera on (WiiBrew, "IR Camera").
        /// Core 3.0.0: with an extension in (the Nunchuk), 0x32 and 0x37, which carry its six bytes too (0x37's dots are basic).
        fn setup(&self, light: u8) {
            self.write(&[0x11, light]);
            if POINTER.load(Ordering::SeqCst) { self.camera_on(self.extension.get()); } else { self.write(&[0x13, 0x00]); self.write(&[0x1a, 0x00]); }
            self.report_mode();
        }

        fn report_mode(&self) {
            let mode = match (POINTER.load(Ordering::SeqCst), self.extension.get()) { (true, true) => 0x37, (true, false) => 0x33, (false, true) => 0x32, (false, false) => 0x30 };
            self.write(&[0x12, 0x00, mode]);
        }

        /// Core 3.0.0: switches an extension on (unencrypted) and asks for its name (answered by a 0x21 report).
        fn extension_on(&self) {
            for (address, byte) in super::super::wiimote_ext::INIT { self.poke(address, &[byte]); }
            self.write(&super::super::wiimote_ext::READ_ID);
        }

        /// Core 3.0.0: the rumble motor on or off (output 0x10; every output report's lowest bit is the rumble).
        fn rumble(&self, on: bool) { self.write(&[0x10, u8::from(on)]); }

        /// Writes `data` to the remote's registers at `address` (output report 0x16).
        fn poke(&self, address: u32, data: &[u8]) {
            let mut report = [0u8; 22];
            report[0] = 0x16;
            report[1] = 0x04;
            report[2..5].copy_from_slice(&address.to_be_bytes()[1..]);
            report[5] = data.len() as u8;
            report[6..6 + data.len()].copy_from_slice(data);
            self.write(&report);
            std::thread::sleep(Duration::from_millis(30));
        }

        fn camera_on(&self, basic: bool) {
            self.write(&[0x13, 0x04]);
            std::thread::sleep(Duration::from_millis(30));
            self.write(&[0x1a, 0x04]);
            std::thread::sleep(Duration::from_millis(30));
            self.poke(0xb00030, &[0x08]);
            // Sensitivity "level 3" (WiiBrew's suggested blocks), then the extended mode (3).
            self.poke(0xb00000, &[0x02, 0x00, 0x00, 0x71, 0x01, 0x00, 0xaa, 0x00, 0x64]);
            self.poke(0xb0001a, &[0x63, 0x03]);
            // Extended (3) beside buttons and motion alone; basic (1) when the report carries an extension's bytes too.
            self.poke(0xb00033, &[if basic { 0x01 } else { 0x03 }]);
            self.poke(0xb00030, &[0x08]);
        }
    }

    /// Asks a slot whether a remote answers: a status request (0x15), then up to 300 ms for its status report (0x20).
    /// An empty slot never answers. The answering remote comes back open, with what its status said.
    fn ask(path: &str) -> Option<(Remote, Option<(u8, bool)>)> {
        let remote = Remote::open(path)?;
        if !remote.write(&[0x15, 0x00]) { return None; }
        let deadline = Instant::now() + Duration::from_millis(300);
        while Instant::now() < deadline {
            match remote.read(Duration::from_millis(100)) {
                Ok(Some(report)) if report.first() == Some(&0x20) => { let info = status_info(&report); return Some((remote, info)); }
                Ok(_) => {}
                Err(()) => return None,
            }
        }
        None
    }

    /// Dolphin runs, or is about to (Core 3.0.0: `hand_over_to_dolphin`). Once it runs, its process alone decides.
    fn dolphin() -> bool {
        if crate::eternal::procs::running("Dolphin.exe") {
            if let Ok(mut at) = HANDOVER.lock() { *at = None; }
            return true;
        }
        handing_over()
    }

    /// Core 3.0.0: one question to each of the bar's slots at once, for a Wii launch while Core isn't reading remotes.
    pub(super) fn probe() -> Vec<RemoteInfo> {
        if crate::eternal::procs::running("Dolphin.exe") { return Vec::new(); }
        let asks: Vec<_> = slots_in_order(remote_paths()).into_iter().map(|(slot, path)| std::thread::spawn(move || {
            ask(&path).map(|(remote, info)| { drop(remote); RemoteInfo { slot, battery: info.map(|(battery, _)| battery), nunchuk: info.is_some_and(|(_, nunchuk)| nunchuk) } })
        })).collect();
        let found: Vec<RemoteInfo> = asks.into_iter().filter_map(|ask| ask.join().ok().flatten()).collect();
        crate::log::info(&format!("[core:wii] asked the bar: remotes on {:?}", found.iter().map(|remote| (remote.slot, remote.nunchuk)).collect::<Vec<_>>()));
        found
    }

    /// The buttons every held remote has down, by slot: what Core sees is all of them together, so two remotes pressing
    /// and letting go of the same button never confuse a screen.
    static PRESSED: Mutex<Vec<(u8, u32)>> = Mutex::new(Vec::new());

    fn together(pressed: &[(u8, u32)]) -> u32 { pressed.iter().fold(0, |all, (_, state)| all | state) }

    /// A remote's buttons changed: the presses and releases the whole set makes, sent to the page. Core 3.0.0: `state` holds
    /// the remote's 16 bits and the Nunchuk's above them (wiimote_ext.rs).
    fn publish(app: &tauri::AppHandle, slot: u8, state: u32) {
        let mut pressed = PRESSED.lock().unwrap_or_else(|e| e.into_inner());
        let before = together(&pressed);
        pressed.retain(|(s, _)| *s != slot);
        if state != 0 { pressed.push((slot, state)); }
        let after = together(&pressed);
        drop(pressed);
        for press in changes(before, after) { let _ = app.emit("core-wiimote", press); }
    }

    fn set_remote(info: Option<RemoteInfo>, slot: u8) {
        let mut remotes = REMOTES.lock().unwrap_or_else(|e| e.into_inner());
        remotes.retain(|remote| remote.slot != slot);
        if let Some(info) = info { remotes.push(info); }
        remotes.sort_by_key(|remote| remote.slot);
    }

    fn held_slots() -> Vec<u8> { REMOTES.lock().map(|r| r.iter().map(|remote| remote.slot).collect()).unwrap_or_default() }

    fn announce(app: &tauri::AppHandle) {
        let slots = held_slots();
        set_status(if slots.is_empty() { Status::Searching } else { Status::Connected });
        crate::log::info(&format!("[core] wii remote: slots answering = {slots:?}"));
        let _ = app.emit("core-wiimote-remotes", state());
    }

    /// The pointer over Core: Windows' own cursor, so whatever Core shows under a mouse lights up the same way.
    #[derive(Default)]
    struct Pointer { at: Option<(f32, f32)>, seen: Option<Instant> }

    impl Pointer {
        /// Smooths the aim a little and moves the cursor, only while Core's window is in front.
        fn aim(&mut self, target: Option<(f32, f32)>) {
            let Some((x, y)) = target else { return };
            let (px, py) = match self.at {
                Some((ax, ay)) if (ax - x).abs() < 0.002 && (ay - y).abs() < 0.002 => (ax, ay),
                Some((ax, ay)) => (ax + (x - ax) * 0.45, ay + (y - ay) * 0.45),
                None => (x, y),
            };
            self.at = Some((px, py));
            self.seen = Some(Instant::now());
            if !crate::eternal::procs::core_in_front() { return; }
            use windows_sys::Win32::UI::WindowsAndMessaging::{GetSystemMetrics, SetCursorPos, SM_CXSCREEN, SM_CYSCREEN};
            unsafe {
                // 3.3.0: on the screen chosen for Core, else Windows' main one.
                let (left, top, width, height) = crate::eternal::screen_choice::chosen_rect()
                    .map_or_else(|| (0, 0, GetSystemMetrics(SM_CXSCREEN), GetSystemMetrics(SM_CYSCREEN)),
                        |screen| (screen.left, screen.top, screen.right - screen.left, screen.bottom - screen.top));
                SetCursorPos(left + (px * (width - 1) as f32).round() as i32, top + (py * (height - 1) as f32).round() as i32);
            }
        }

        /// The dots were seen a moment ago: A clicks where the remote points.
        fn live(&self) -> bool { self.seen.is_some_and(|seen| seen.elapsed() < Duration::from_millis(400)) && crate::eternal::procs::core_in_front() }

        fn click(down: bool) {
            use windows_sys::Win32::UI::Input::KeyboardAndMouse::{SendInput, INPUT, INPUT_0, INPUT_MOUSE, MOUSEINPUT, MOUSEEVENTF_LEFTDOWN, MOUSEEVENTF_LEFTUP};
            let input = INPUT { r#type: INPUT_MOUSE, Anonymous: INPUT_0 { mi: MOUSEINPUT {
                dx: 0, dy: 0, mouseData: 0, dwFlags: if down { MOUSEEVENTF_LEFTDOWN } else { MOUSEEVENTF_LEFTUP }, time: 0, dwExtraInfo: crate::eternal::steam_echo::CORE_INPUT_MARK } } };
            unsafe { SendInput(1, &input, std::mem::size_of::<INPUT>() as i32); }
        }
    }

    /// Core 2.4.0: the bar's watcher. Every few seconds (while Core may read remotes and Dolphin is closed) it asks each slot
    /// nobody holds whether a remote answers, and gives each one that does its own reader (`hold`).
    pub(super) fn run(app: tauri::AppHandle) {
        let mut last_probe = Instant::now() - Duration::from_secs(60);
        loop {
            if !ENABLED.load(Ordering::SeqCst) { set_status(Status::Off); std::thread::sleep(Duration::from_secs(1)); continue; }
            if dolphin() {
                if held_slots().is_empty() { set_status(Status::Dolphin); }
                // Core 3.4.0 (his "Can I close the game just with the wii more?", signed off 26 Dec): while Dolphin has the
                // remotes, Core only listens (no writes) for minus and plus held together.
                if crate::eternal::procs::running("Dolphin.exe") { listen_while_dolphin(&app); }
                std::thread::sleep(Duration::from_millis(1500));
                continue;
            }
            if held_slots().is_empty() { set_status(Status::Searching); }
            let held = held_slots();
            // Core 3.4.0 (the stutter in Core's menus): asking an empty slot waits up to 300 ms on the same bar, so while a
            // remote is in his hand the empty slots are asked only every 20 s, not every 2 s.
            if !held.is_empty() && ext_in_hand_recently() && last_probe.elapsed() < Duration::from_secs(20) {
                std::thread::sleep(Duration::from_secs(2));
                continue;
            }
            last_probe = Instant::now();
            for (slot, path) in slots_in_order(remote_paths()) {
                if held.contains(&slot) { continue; }
                let Some((remote, info)) = ask(&path) else { continue };
                let product = path_ids(&path).map_or(PRODUCTS[0], |(_, product)| product);
                let (battery, nunchuk) = info.map_or((None, false), |(battery, nunchuk)| (Some(battery), nunchuk));
                set_remote(Some(RemoteInfo { slot, battery, nunchuk }), slot);
                crate::log::info(&crate::eternal::pads::change_line(true, &format!("Wii Remote (slot {slot})"), VENDOR, product, "dolphinbar"));
                announce(&app);
                let app = app.clone();
                let started = std::thread::Builder::new().name(format!("core-wiimote-{slot}")).spawn(move || {
                    hold(&app, slot, remote);
                    publish(&app, slot, 0);
                    set_remote(None, slot);
                    crate::log::info(&crate::eternal::pads::change_line(false, &format!("Wii Remote (slot {slot})"), VENDOR, product, "dolphinbar"));
                    announce(&app);
                });
                if started.is_err() { set_remote(None, slot); }
            }
            std::thread::sleep(Duration::from_secs(2));
        }
    }

    fn ext_in_hand_recently() -> bool { super::super::wiimote_ext::in_hand() }

    /// Slots Core listens to while Dolphin runs (Core 3.4.0).
    static LISTENING: Mutex<Vec<u8>> = Mutex::new(Vec::new());

    /// Core 3.4.0: one quiet listener per bar slot while Dolphin runs. Each opens the slot to read only, never writes (Dolphin
    /// owns the report mode, lights and rumble), and Windows gives every open handle the same reports.
    fn listen_while_dolphin(app: &tauri::AppHandle) {
        for (slot, path) in slots_in_order(remote_paths()) {
            {
                let mut listening = LISTENING.lock().unwrap_or_else(|e| e.into_inner());
                if listening.contains(&slot) { continue; }
                listening.push(slot);
            }
            let app = app.clone();
            let started = std::thread::Builder::new().name(format!("core-wiimote-listen-{slot}")).spawn(move || {
                if let Some(remote) = Remote::open_with(&path, false) { listen(&app, slot, &remote); }
                LISTENING.lock().unwrap_or_else(|e| e.into_inner()).retain(|held| *held != slot);
            });
            if started.is_err() { LISTENING.lock().unwrap_or_else(|e| e.into_inner()).retain(|held| *held != slot); }
        }
    }

    /// Core 3.4.0: minus and plus held together for 2 s open the Control Center over the Wii game, where the remote can close
    /// it; while Core's window is in front the remote's presses drive Core (Dolphin doesn't take them in the background).
    fn listen(app: &tauri::AppHandle, slot: u8, remote: &Remote) {
        let mut combo = super::Combo::default();
        let mut state = 0u16;
        let mut driving = false;
        let mut checked = Instant::now();
        loop {
            if !ENABLED.load(Ordering::SeqCst) { break; }
            if checked.elapsed() >= Duration::from_secs(1) {
                checked = Instant::now();
                if !crate::eternal::procs::running("Dolphin.exe") { break; }
            }
            match remote.read(Duration::from_millis(100)) {
                Ok(Some(report)) => {
                    if let Some(next) = buttons(&report) { state = next; }
                }
                Ok(None) => {}
                Err(()) => break,
            }
            if combo.step(state, Instant::now()) {
                crate::log::info(&format!("[core:wii] minus and plus held 2 s on slot {slot}: Control Center over the Wii game"));
                crate::guide::open_panel(app, false);
            }
            let front = crate::eternal::procs::core_in_front();
            if front { publish(app, slot, u32::from(state)); driving = true; }
            else if driving { publish(app, slot, 0); driving = false; }
        }
        if driving { publish(app, slot, 0); }
    }

    /// One remote's reader, until it goes quiet for good, Core stops reading remotes, or Dolphin starts.
    fn hold(app: &tauri::AppHandle, slot: u8, remote: Remote) {
        use super::super::wiimote_ext as ext;
        // Core 3.0.0: what's in the extension port (the first status report says whether something is), the Nunchuk's rest
        // point and its menu bits, and the buzzes already played.
        let mut plugged = false;
        let mut extension = ext::Extension::None;
        let mut centre: Option<(u8, u8)> = None;
        let mut nunchuk_bits = 0u32;
        let mut buzzes = (ext::buzz_count(), ext::check_buzz_count());
        let mut buzz_until: Option<Instant> = None;
        remote.setup(slot_light(slot));
        remote.write(&[0x15, 0x00]); // Core 3.0.0: a status report at once, so a Nunchuk already in is found
        let mut state = 0u16;
        let mut checked = Instant::now();
        let mut pointer = Pointer::default();
        let mut alive = Liveness::new(Instant::now());
        // A pressed while the remote pointed at the screen is a click, released as one too.
        let mut clicking = false;
        const A: u16 = 0x08 << 8;
        let mut pointer_seen = POINTER_CHANGED.load(Ordering::SeqCst);
        let mut last_button = Instant::now() - Duration::from_secs(1);
        // Core 3.4.0 (his 26 Dec "the pointer has heavy stutter and the buttons barely come through", only in Core): reports
        // read and the longest gap between two, logged every 30 s while the remote is used, to prove where the stutter is.
        let mut stats = (0u32, Duration::ZERO, Instant::now(), Instant::now());
        loop {
            if !ENABLED.load(Ordering::SeqCst) { break; }
            // Core 3.0.0: a Wii game is starting with the real remote: let go now, before Dolphin looks for it.
            if handing_over() {
                if buzz_until.is_some() { remote.rumble(false); } // a menu buzz mid-way never stays on in Dolphin's hands
                crate::log::info(&format!("[core] wii remote: a Wii game is starting, handing slot {slot} over"));
                break;
            }
            let pointer_now = POINTER_CHANGED.load(Ordering::SeqCst);
            if pointer_now != pointer_seen { pointer_seen = pointer_now; remote.setup(slot_light(slot)); pointer = Pointer::default(); }
            let now = Instant::now();
            // Core 3.0.0: a menu's haptic tick buzzes the remote in his hand; the Check page's buzz always does.
            let wanted = (ext::buzz_count(), ext::check_buzz_count());
            if wanted != buzzes {
                // Core 3.4.0: no buzz for a tile the pointer passes over (a rumble write waits on the same thread that reads,
                // so a sweep across the tiles stalled its own pointer); D-pad and buttons still buzz.
                let menu = wanted.0 != buzzes.0 && ext::in_hand() && !(pointer.live() && last_button.elapsed() > Duration::from_millis(300));
                let check = wanted.1 != buzzes.1;
                buzzes = wanted;
                if menu || check {
                    remote.rumble(true);
                    buzz_until = Some(now + Duration::from_millis(if check { 450 } else { ext::BUZZ_MS }));
                }
            }
            if buzz_until.is_some_and(|until| now >= until) { buzz_until = None; remote.rumble(false); }
            if now.duration_since(checked) >= Duration::from_secs(1) {
                checked = now;
                // Dolphin first: let go at once; the watcher waits for it to close.
                if dolphin() {
                    if buzz_until.is_some() { remote.rumble(false); }
                    crate::log::info(&format!("[core] wii remote: Dolphin started, handing slot {slot} over"));
                    break;
                }
            }
            match alive.check(now) {
                Check::Ask => { remote.write(&[0x15, 0x00]); }
                Check::Gone => { crate::log::info(&format!("[core] wii remote: slot {slot} stopped answering (turned off)")); break; }
                Check::Fine => {}
            }
            match remote.read(Duration::from_millis(100)) {
                Ok(Some(first)) => {
                  // Core 3.4.0: whatever queued up behind a stall is read at once (up to eight reports): every button edge is
                  // kept, and the pointer aims only at the newest dots, so a stall never leaves a backlog to crawl through.
                  let mut batch = vec![first];
                  while batch.len() < 8 { match remote.read(Duration::from_millis(1)) { Ok(Some(next)) => batch.push(next), _ => break } }
                  let newest = batch.len() - 1;
                  for (index, report) in batch.into_iter().enumerate() {
                    let heard = Instant::now();
                    stats.0 += 1;
                    stats.1 = stats.1.max(heard.duration_since(stats.3));
                    stats.3 = heard;
                    alive.heard(heard);
                    if let Some((battery, nunchuk)) = status_info(&report) {
                        // Core 3.0.0: something went into the port or came out: switch it on and ask its name, or let go
                        // of what the Nunchuk held.
                        if nunchuk != plugged {
                            plugged = nunchuk;
                            centre = None;
                            // The camera's layout changes with the report (basic beside an extension), so set it all again.
                            remote.extension.set(plugged);
                            remote.setup(slot_light(slot));
                            if plugged { remote.extension_on(); } else {
                                extension = ext::Extension::None;
                                ext::set_extension(slot, Some(extension));
                                if nunchuk_bits != 0 { nunchuk_bits = 0; publish(app, slot, u32::from(if clicking { state & !A } else { state })); }
                            }
                        }
                        // A status report switches the remote back to its default mode: set ours again.
                        remote.report_mode();
                        set_remote(Some(RemoteInfo { slot, battery: Some(battery), nunchuk: extension == ext::Extension::Nunchuk }), slot);
                    }
                    if let Some(found) = ext::extension_from_read(&report) {
                        extension = found;
                        ext::set_extension(slot, Some(found));
                        let battery = REMOTES.lock().ok().and_then(|remotes| remotes.iter().find(|r| r.slot == slot).and_then(|r| r.battery));
                        set_remote(Some(RemoteInfo { slot, battery, nunchuk: found == ext::Extension::Nunchuk }), slot);
                        remote.report_mode();
                    }
                    let reading = (extension == ext::Extension::Nunchuk).then(|| ext::extension_bytes(&report).and_then(ext::nunchuk)).flatten();
                    if let Some(reading) = reading {
                        let rest = *centre.get_or_insert_with(|| ext::centre_of(reading));
                        let next = ext::menu_bits(reading, rest, nunchuk_bits);
                        if next != nunchuk_bits {
                            if next & !nunchuk_bits != 0 { ext::pressed_now(); }
                            nunchuk_bits = next;
                            publish(app, slot, u32::from(if clicking { state & !A } else { state }) | nunchuk_bits);
                        }
                    }
                    if index == newest && POINTER.load(Ordering::SeqCst) { pointer.aim(aim(&ir_dots(&report))); }
                    if let Some(next) = buttons(&report) {
                        let (was, now_down) = (state & A != 0, next & A != 0);
                        if was != now_down && (clicking || (now_down && POINTER.load(Ordering::SeqCst) && pointer.live())) {
                            clicking = now_down;
                            Pointer::click(now_down);
                        }
                        if next & !state != 0 { ext::pressed_now(); last_button = Instant::now(); }
                        state = next;
                        publish(app, slot, u32::from(if clicking { next & !A } else { next }) | nunchuk_bits);
                    }
                  }
                  if stats.2.elapsed() >= Duration::from_secs(30) {
                      if ext::in_hand() {
                          crate::log::info(&format!("[core:wii] slot {slot}: {} reports in {} s, longest gap {} ms", stats.0, stats.2.elapsed().as_secs(), stats.1.as_millis()));
                      }
                      stats = (0, Duration::ZERO, Instant::now(), stats.3);
                  }
                }
                Ok(None) => {}
                Err(()) => { crate::log::info(&format!("[core] wii remote: slot {slot} disconnected")); break; }
            }
        }
        if clicking { Pointer::click(false); }
        if buzz_until.is_some() { remote.rumble(false); }
        ext::set_extension(slot, None);
        drop(remote);
    }
}

#[cfg(not(windows))]
mod platform {
    pub(super) fn run(_app: tauri::AppHandle) {}
    pub(super) fn probe() -> Vec<super::RemoteInfo> { Vec::new() }
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn minus_and_plus_held_two_seconds_fire_once() {
        let start = std::time::Instant::now();
        let mut combo = super::Combo::default();
        assert!(!combo.step(super::PLUS_MINUS, start));
        assert!(!combo.step(super::PLUS_MINUS, start + std::time::Duration::from_millis(1900)));
        assert!(combo.step(super::PLUS_MINUS, start + std::time::Duration::from_millis(2000)));
        assert!(!combo.step(super::PLUS_MINUS, start + std::time::Duration::from_millis(3000)), "once per hold");
        assert!(!combo.step(0x10, start + std::time::Duration::from_millis(3100)), "plus alone lets go");
        assert!(!combo.step(super::PLUS_MINUS, start + std::time::Duration::from_millis(3200)));
        assert!(combo.step(super::PLUS_MINUS, start + std::time::Duration::from_millis(5200)));
    }

    #[test]
    fn reads_the_core_buttons() {
        // A and the D-pad up, report 0x30.
        let state = buttons(&[0x30, 0x08, 0x08]).unwrap();
        let presses = changes(0, u32::from(state));
        assert!(presses.iter().any(|p| p.action == "up" && p.pressed));
        assert!(presses.iter().any(|p| p.action == "a" && p.pressed));
        assert_eq!(presses.len(), 2);
        assert!(buttons(&[0x3d, 0, 0]).is_none());
        assert!(changes(u32::from(state), u32::from(state)).is_empty());
    }

    #[test]
    fn the_nunchuk_rides_with_the_remote() {
        use super::super::wiimote_ext::{C, RIGHT};
        let presses = changes(0, 0x0800 | RIGHT | C); // A, and the Nunchuk pushed right with C
        assert!(presses.iter().any(|p| p.action == "a" && p.pressed && !p.nunchuk));
        assert!(presses.iter().any(|p| p.action == "right" && p.pressed && p.nunchuk));
        assert!(presses.iter().any(|p| p.action == "lb" && p.pressed && p.nunchuk));
        // Letting go of the slot (Dolphin starting) lets go of everything, the Nunchuk's too.
        let released = changes(0x0800 | RIGHT | C, 0);
        assert_eq!(released.len(), 3);
        assert!(released.iter().all(|p| !p.pressed));
    }

    #[test]
    fn one_and_two_are_x_and_y() {
        // 1 (0x02) and 2 (0x01) in byte 2 (Core 2.3.0: they sent nothing before).
        let state = buttons(&[0x30, 0x00, 0x03]).unwrap();
        let presses = changes(0, u32::from(state));
        assert!(presses.iter().any(|p| p.action == "x" && p.pressed));
        assert!(presses.iter().any(|p| p.action == "y" && p.pressed));
        assert_eq!(presses.len(), 2);
    }

    #[test]
    fn reads_the_ir_dots_and_aims_between_them() {
        // Two dots at x 300 and 700 (700 = 0x2bc: low byte 0xbc, high bits 2), y 384 (0x180: low 0x80, high 1).
        let report = [0x33, 0, 0, 0x80, 0x80, 0x80, 0x2c, 0x80, 0x51, 0xbc, 0x80, 0x60, 0xff, 0xff, 0xff, 0xff, 0xff, 0xff];
        let dots = ir_dots(&report);
        assert_eq!(dots, vec![(300, 384), (700, 384)]);
        let (x, y) = aim(&dots).unwrap();
        assert!((x - 0.5).abs() < 0.02 && (y - 0.5).abs() < 0.02);
        assert!(aim(&dots[..1]).is_none());
        assert!(ir_dots(&[0x30, 0, 0]).is_empty());
    }

    #[test]
    fn knows_the_remote_behind_the_bar() {
        assert!(is_remote_path(r"\\?\hid#vid_057e&pid_0306&col01#8&1#{4d1e55b2-f16f-11cf-88cb-001111000030}"));
        assert!(is_remote_path(r"\\?\HID#VID_057E&PID_0330#9&2"));
        assert!(!is_remote_path(r"\\?\hid#vid_057e&pid_2009#1"));
        assert!(!is_remote_path(r"\\?\hid#vid_054c&pid_0306#1"));
    }

    #[test]
    fn dolphin_bar_slots_in_a_steady_order() {
        // The bar always shows four devices, whatever order Windows lists them in; slot 1 is always the same one.
        let paths = vec![
            r"\\?\hid#vid_057e&pid_0306#8&2&0&0003".to_owned(), r"\\?\hid#vid_057e&pid_0306#8&2&0&0001".to_owned(),
            r"\\?\HID#VID_057E&PID_0306#8&2&0&0002".to_owned(), r"\\?\hid#vid_057e&pid_0306#8&2&0&0000".to_owned(),
        ];
        let slots = slots_in_order(paths);
        assert_eq!(slots.len(), 4);
        assert_eq!(slots[0], (1, r"\\?\hid#vid_057e&pid_0306#8&2&0&0000".to_owned()));
        assert_eq!(slots[3].0, 4);
        assert!(slots[3].1.ends_with("0003"));
        assert_eq!((slot_light(1), slot_light(2), slot_light(4)), (0x10, 0x20, 0x80));
        assert_eq!(path_ids(r"\\?\hid#vid_057e&pid_0330#1"), Some((0x057e, 0x0330)));
    }

    #[test]
    fn a_status_report_gives_battery_and_nunchuk() {
        // 0x20: buttons (2), flags (0x02 = extension in), two reserved bytes, battery 0x64 (half of 0xC8).
        assert_eq!(status_info(&[0x20, 0, 0, 0x02, 0, 0, 0x64]), Some((50, true)));
        assert_eq!(status_info(&[0x20, 0, 0, 0x00, 0, 0, 0xff]), Some((100, false)));
        assert_eq!(status_info(&[0x30, 0, 0]), None);
        assert_eq!(status_info(&[0x20, 0, 0]), None);
    }

    #[test]
    fn a_remote_turned_off_is_gone_within_five_seconds() {
        use std::time::{Duration, Instant};
        let start = Instant::now();
        let at = |ms: u64| start + Duration::from_millis(ms);
        let mut alive = Liveness::new(start);
        assert_eq!(alive.check(at(1000)), Check::Fine);
        // Quiet for two seconds: asked once, then again, then gone; never later than five seconds after the last report.
        let mut gone_at = None;
        let mut asks = 0;
        for ms in (0..6000).step_by(100) {
            match alive.check(at(ms)) { Check::Ask => asks += 1, Check::Gone => { gone_at = Some(ms); break; } Check::Fine => {} }
        }
        assert_eq!(asks, 2);
        let gone_at = gone_at.expect("a silent remote is dropped");
        assert!(gone_at <= 5000, "gone after {gone_at} ms");
        // A remote that answers the ask stays.
        let mut alive = Liveness::new(start);
        assert_eq!(alive.check(at(2000)), Check::Ask);
        alive.heard(at(2100));
        assert_eq!(alive.check(at(3700)), Check::Fine);
        assert_eq!(alive.check(at(4200)), Check::Ask);
    }
}
