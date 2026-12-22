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
//! Report layout from WiiBrew (Wiimote/Protocol): output 0x11 player lights, 0x12 report mode,
//! 0x15 status request; input 0x20 status, 0x30..0x37 data, all with the core buttons in bytes 1-2.

use serde::Serialize;
use std::sync::atomic::{AtomicBool, Ordering};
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
static POINTER_CHANGED: AtomicBool = AtomicBool::new(false);
static STARTED: AtomicBool = AtomicBool::new(false);
static STATUS: Mutex<Status> = Mutex::new(Status::Off);

pub fn status() -> Status { *STATUS.lock().unwrap_or_else(|e| e.into_inner()) }
fn set_status(next: Status) { *STATUS.lock().unwrap_or_else(|e| e.into_inner()) = next; }

/// What the frontend gets for each button: one of Aster's input actions, pressed or released.
#[derive(Clone, Serialize)]
pub struct Press { pub action: &'static str, pub pressed: bool }

const VENDOR: u16 = 0x057e;
const PRODUCTS: [u16; 2] = [0x0306, 0x0330];

/// (byte, bit, action): byte 1 holds the D-pad and plus, byte 2 the rest (WiiBrew, "Core Buttons").
/// Core 2.3.0 (the controls map): 1 is X (options) and 2 is Y (search; held, Jarvis), so a Wii Remote alone reaches
/// every meaning; minus is View (tap Orbit, hold Home on this remote, src/eternal/devices/wiimote.ts).
const BUTTONS: [(usize, u8, &str); 11] = [
    (1, 0x08, "up"), (1, 0x04, "down"), (1, 0x01, "left"), (1, 0x02, "right"), (1, 0x10, "menu"),
    (2, 0x08, "a"), (2, 0x04, "b"), (2, 0x10, "view"), (2, 0x80, "home"), (2, 0x02, "x"), (2, 0x01, "y"),
];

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

fn changes(before: u16, after: u16) -> Vec<Press> {
    BUTTONS.iter().filter_map(|&(byte, bit, action)| {
        let (was, now) = (pressed(before, byte, bit), pressed(after, byte, bit));
        (was != now).then_some(Press { action, pressed: now })
    }).collect()
}

/// A HID interface path names its device: `\\?\hid#vid_057e&pid_0306#...`.
fn is_remote_path(path: &str) -> bool {
    let lower = path.to_ascii_lowercase();
    let id = |key: &str| lower.find(key).and_then(|at| lower.get(at + key.len()..at + key.len() + 4))
        .and_then(|hex| u16::from_str_radix(hex, 16).ok());
    id("vid_") == Some(VENDOR) && id("pid_").is_some_and(|pid| PRODUCTS.contains(&pid))
}

/// Turns the IR pointer on or off (Settings › Controllers › Wii Remote).
pub fn set_pointer(enabled: bool) {
    if POINTER.swap(enabled, Ordering::SeqCst) != enabled { POINTER_CHANGED.store(true, Ordering::SeqCst); }
}

/// The IR camera's dots in an extended report (0x33, bytes 6..18): up to four (x 0..1023, y 0..767).
fn ir_dots(report: &[u8]) -> Vec<(u16, u16)> {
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

    fn remote_paths() -> Vec<Vec<u16>> {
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
                .filter(|path| is_remote_path(&String::from_utf16_lossy(path)))
                .map(|path| path.iter().copied().chain(std::iter::once(0)).collect()).collect()
        }
    }

    struct Remote { handle: HANDLE, event: HANDLE }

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
        fn open(path: &[u16]) -> Option<Self> {
            unsafe {
                let handle = CreateFileW(path.as_ptr(), GENERIC_READ | GENERIC_WRITE, FILE_SHARE_READ | FILE_SHARE_WRITE,
                    std::ptr::null(), OPEN_EXISTING, FILE_FLAG_OVERLAPPED, std::ptr::null_mut());
                if handle == INVALID_HANDLE_VALUE || handle.is_null() { return None; }
                let event = CreateEventW(std::ptr::null(), 1, 0, std::ptr::null());
                if event.is_null() { CloseHandle(handle); return None; }
                Some(Self { handle, event })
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

        /// Player light 1, then the report mode: core buttons only (0x30), or with the pointer on, buttons,
        /// motion and the IR camera's dots (0x33), after switching the camera on (WiiBrew, "IR Camera").
        fn setup(&self) {
            self.write(&[0x11, 0x10]);
            if POINTER.load(Ordering::SeqCst) { self.camera_on(); } else { self.write(&[0x13, 0x00]); self.write(&[0x1a, 0x00]); }
            self.report_mode();
        }

        fn report_mode(&self) { self.write(&[0x12, 0x00, if POINTER.load(Ordering::SeqCst) { 0x33 } else { 0x30 }]); }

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

        fn camera_on(&self) {
            self.write(&[0x13, 0x04]);
            std::thread::sleep(Duration::from_millis(30));
            self.write(&[0x1a, 0x04]);
            std::thread::sleep(Duration::from_millis(30));
            self.poke(0xb00030, &[0x08]);
            // Sensitivity "level 3" (WiiBrew's suggested blocks), then the extended mode (3).
            self.poke(0xb00000, &[0x02, 0x00, 0x00, 0x71, 0x01, 0x00, 0xaa, 0x00, 0x64]);
            self.poke(0xb0001a, &[0x63, 0x03]);
            self.poke(0xb00033, &[0x03]);
            self.poke(0xb00030, &[0x08]);
        }
    }

    /// The first slot of the bar with a remote that answers a status request.
    fn find() -> Option<Remote> {
        for path in remote_paths() {
            let Some(remote) = Remote::open(&path) else { continue };
            if !remote.write(&[0x15, 0x00]) { continue; }
            let deadline = Instant::now() + Duration::from_millis(500);
            while Instant::now() < deadline {
                match remote.read(Duration::from_millis(150)) {
                    Ok(Some(report)) if report.first() == Some(&0x20) => return Some(remote),
                    Ok(_) => {}
                    Err(()) => break,
                }
            }
        }
        None
    }

    fn dolphin() -> bool { crate::eternal::procs::running("Dolphin.exe") }

    fn release(app: &tauri::AppHandle, state: u16) {
        for press in changes(state, 0) { let _ = app.emit("core-wiimote", press); }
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
                let (width, height) = (GetSystemMetrics(SM_CXSCREEN), GetSystemMetrics(SM_CYSCREEN));
                SetCursorPos((px * (width - 1) as f32).round() as i32, (py * (height - 1) as f32).round() as i32);
            }
        }

        /// The dots were seen a moment ago: A clicks where the remote points.
        fn live(&self) -> bool { self.seen.is_some_and(|seen| seen.elapsed() < Duration::from_millis(400)) && crate::eternal::procs::core_in_front() }

        fn click(down: bool) {
            use windows_sys::Win32::UI::Input::KeyboardAndMouse::{SendInput, INPUT, INPUT_0, INPUT_MOUSE, MOUSEINPUT, MOUSEEVENTF_LEFTDOWN, MOUSEEVENTF_LEFTUP};
            let input = INPUT { r#type: INPUT_MOUSE, Anonymous: INPUT_0 { mi: MOUSEINPUT {
                dx: 0, dy: 0, mouseData: 0, dwFlags: if down { MOUSEEVENTF_LEFTDOWN } else { MOUSEEVENTF_LEFTUP }, time: 0, dwExtraInfo: 0 } } };
            unsafe { SendInput(1, &input, std::mem::size_of::<INPUT>() as i32); }
        }
    }

    pub(super) fn run(app: tauri::AppHandle) {
        loop {
            if !ENABLED.load(Ordering::SeqCst) { set_status(Status::Off); std::thread::sleep(Duration::from_secs(1)); continue; }
            if dolphin() { set_status(Status::Dolphin); std::thread::sleep(Duration::from_millis(1500)); continue; }
            set_status(Status::Searching);
            let Some(remote) = find() else { std::thread::sleep(Duration::from_secs(3)); continue };
            remote.setup();
            set_status(Status::Connected);
            crate::log::info("[core] wii remote: connected through the DolphinBar");
            let mut state = 0u16;
            let mut checked = Instant::now();
            let mut pointer = Pointer::default();
            // A pressed while the remote pointed at the screen is a click, released as one too.
            let mut clicking = false;
            loop {
                if !ENABLED.load(Ordering::SeqCst) { release(&app, state); if clicking { Pointer::click(false); } break; }
                if POINTER_CHANGED.swap(false, Ordering::SeqCst) { remote.setup(); pointer = Pointer::default(); }
                if checked.elapsed() >= Duration::from_secs(1) {
                    checked = Instant::now();
                    // Dolphin first: let go at once and wait for it to close (the outer loop).
                    if dolphin() {
                        release(&app, state);
                        if clicking { Pointer::click(false); }
                        crate::log::info("[core] wii remote: Dolphin started, handing the remote over");
                        break;
                    }
                }
                match remote.read(Duration::from_millis(100)) {
                    Ok(Some(report)) => {
                        if report.first() == Some(&0x20) { remote.report_mode(); }
                        if POINTER.load(Ordering::SeqCst) { pointer.aim(aim(&ir_dots(&report))); }
                        if let Some(next) = buttons(&report) {
                            for press in changes(state, next) {
                                if press.action == "a" && (clicking || (press.pressed && POINTER.load(Ordering::SeqCst) && pointer.live())) {
                                    clicking = press.pressed;
                                    Pointer::click(press.pressed);
                                    continue;
                                }
                                let _ = app.emit("core-wiimote", press);
                            }
                            state = next;
                        }
                    }
                    Ok(None) => {}
                    Err(()) => {
                        release(&app, state);
                        if clicking { Pointer::click(false); }
                        crate::log::info("[core] wii remote: disconnected");
                        break;
                    }
                }
            }
            drop(remote);
        }
    }
}

#[cfg(not(windows))]
mod platform {
    pub(super) fn run(_app: tauri::AppHandle) {}
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn reads_the_core_buttons() {
        // A and the D-pad up, report 0x30.
        let state = buttons(&[0x30, 0x08, 0x08]).unwrap();
        let presses = changes(0, state);
        assert!(presses.iter().any(|p| p.action == "up" && p.pressed));
        assert!(presses.iter().any(|p| p.action == "a" && p.pressed));
        assert_eq!(presses.len(), 2);
        assert!(buttons(&[0x3d, 0, 0]).is_none());
        assert!(changes(state, state).is_empty());
    }

    #[test]
    fn one_and_two_are_x_and_y() {
        // 1 (0x02) and 2 (0x01) in byte 2 (Core 2.3.0: they sent nothing before).
        let state = buttons(&[0x30, 0x00, 0x03]).unwrap();
        let presses = changes(0, state);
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
}
