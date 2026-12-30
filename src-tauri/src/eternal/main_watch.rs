//! Core 3.3.0 (his 3.2.0 tour, N1): "Core froze in a game and restarted itself". At 5:59 PM over Red Dead Redemption the
//! main thread stopped for 30 s, four Home presses did nothing and the watchdog ended Core with exit 76; the log never said
//! what held it. crash_watch.rs (Aster's watcher) now hands this module its beats, and this module says where the main
//! thread is:
//!
//! - a breadcrumb: the last Core step on the main thread (`step`, set by the Control Center's open and close paths and by
//!   Tauri's run loop events), the page command in flight (crash_watch's own record), and whether a game is held still under
//!   the Control Center (`note_game_held`);
//! - a heartbeat line every 5 minutes: how fast the main thread answers, the slowest answer since the last line and what was
//!   in flight then; and a line for any hold of 1.5 s or more, once it ends (N8's 7 s block reads as one of those);
//! - a where-stuck line at 5 s and again just before exit 76: the breadcrumb, plus two samples of the main thread's own call
//!   stack (module + offset for each frame, with the nearest exported name for Windows' own DLLs, so "win32u.dll
//!   NtUserSetWindowPos" or "combase.dll" tells a window call to a frozen game from a COM wait), and whether the two samples
//!   agree. The stack is read from a thread of its own, with a time limit, so the watchdog's exit is never held by it.
//!
//! Nothing here touches a window or blocks the main thread: the breadcrumbs are a try_lock, and the stack is read with the
//! main thread suspended for the few microseconds it takes to read its registers and copy the top of its stack, with no
//! allocation or lock while it is. The copy is what gets walked: the main thread goes on meanwhile, and walking a stack that
//! moves can follow a torn value to an address nobody owns, which would end Core.

use std::sync::atomic::{AtomicBool, AtomicU32, AtomicU64, Ordering};
use std::sync::{Mutex, OnceLock};
use std::time::Instant;

static START: OnceLock<Instant> = OnceLock::new();
fn now_ms() -> u64 { START.get_or_init(Instant::now).elapsed().as_millis() as u64 }

/// The main thread's id, read on the main thread by its first beat.
static MAIN_THREAD: AtomicU32 = AtomicU32::new(0);
/// When the beat now waiting for the main thread was queued (0: none waiting).
static OUTSTANDING: AtomicU64 = AtomicU64::new(0);
static LAST_LATENCY: AtomicU64 = AtomicU64::new(0);
/// Since when a game has been held still under the Control Center (0: none).
static GAME_HELD_SINCE: AtomicU64 = AtomicU64::new(0);
static GAME_HELD: AtomicBool = AtomicBool::new(false);

/// Core 4.0.0 (item 27): how long the beat now queued has waited for the main thread (0: none waiting).
pub fn waiting_ms() -> u64 {
    let outstanding = OUTSTANDING.load(Ordering::Acquire);
    if outstanding == 0 { 0 } else { now_ms().saturating_sub(outstanding) }
}

/// The last Core step on the main thread, and when it began.
static STEP: Mutex<Option<(&'static str, u64)>> = Mutex::new(None);

/// A breadcrumb on the main thread: what Core is doing there now. Never blocks: a busy lock just skips this one.
pub fn step(what: &'static str) {
    if let Ok(mut slot) = STEP.try_lock() { *slot = Some((what, now_ms())); }
}

/// The last event Tauri's run loop handed out (every one but the constant "events cleared"), and when.
static EVENT: Mutex<Option<(&'static str, u64)>> = Mutex::new(None);

/// lib.rs's run loop: what it is handling now. Never blocks.
pub fn run_event(event: &tauri::RunEvent) {
    let kind = match event {
        tauri::RunEvent::MainEventsCleared => return,
        tauri::RunEvent::WindowEvent { .. } => "a window event",
        tauri::RunEvent::WebviewEvent { .. } => "a webview event",
        tauri::RunEvent::Ready => "ready",
        tauri::RunEvent::Resumed => "resumed",
        tauri::RunEvent::ExitRequested { .. } => "exit requested",
        tauri::RunEvent::Exit => "exit",
        _ => "another event",
    };
    if let Ok(mut slot) = EVENT.try_lock() { *slot = Some((kind, now_ms())); }
}

/// guide.rs: a game was held still under the Control Center, or let go.
pub fn note_game_held(held: bool) {
    if GAME_HELD.swap(held, Ordering::AcqRel) != held {
        GAME_HELD_SINCE.store(if held { now_ms().max(1) } else { 0 }, Ordering::Release);
    }
}

/// crash_watch.rs's watcher queued a beat for the main thread; returns its time, for `beat_ran`.
pub fn beat_queued() -> u64 {
    let at = now_ms().max(1);
    OUTSTANDING.store(at, Ordering::Release);
    at
}

/// The beat ran on the main thread.
pub fn beat_ran(queued: u64) {
    if MAIN_THREAD.load(Ordering::Relaxed) == 0 { MAIN_THREAD.store(current_thread_id(), Ordering::Release); }
    let _ = OUTSTANDING.compare_exchange(queued, 0, Ordering::AcqRel, Ordering::Acquire);
    LAST_LATENCY.store(now_ms().saturating_sub(queued), Ordering::Release);
}

#[cfg(windows)]
fn current_thread_id() -> u32 { unsafe { windows_sys::Win32::System::Threading::GetCurrentThreadId() } }
#[cfg(not(windows))]
fn current_thread_id() -> u32 { 0 }

/// What was in flight, in words: the step, the page command and a held game.
fn in_flight(now: u64, command: Option<(String, u64)>) -> String {
    let step = STEP.lock().ok().and_then(|slot| *slot);
    let event = EVENT.lock().ok().and_then(|slot| *slot);
    let held = GAME_HELD_SINCE.load(Ordering::Acquire);
    let mut words = describe(now, step, command, (held != 0).then(|| now.saturating_sub(held)));
    if let Some((kind, at)) = event { words.push_str(&format!(", run loop's last event {kind} ({:.1} s ago)", now.saturating_sub(at) as f64 / 1000.0)); }
    words
}

/// Pure: the breadcrumb in words.
pub fn describe(now: u64, step: Option<(&str, u64)>, command: Option<(String, u64)>, held_ms: Option<u64>) -> String {
    let mut parts = vec![match step {
        Some((what, at)) => format!("last step {what} ({:.1} s ago)", now.saturating_sub(at) as f64 / 1000.0),
        None => "no step yet".to_owned(),
    }];
    if let Some((command, secs)) = command { parts.push(format!("page command {command} running {secs} s")); }
    if let Some(held) = held_ms { parts.push(format!("a game held still under the Control Center for {:.1} s", held as f64 / 1000.0)); }
    parts.join(", ")
}

/// A hold under way: since when, the longest so far, and what was in flight as it began.
struct Watch { stall: Option<(u64, String)>, window_start: u64, slowest: (u64, String) }
static WATCH: Mutex<Watch> = Mutex::new(Watch { stall: None, window_start: 0, slowest: (0, String::new()) });

/// A hold this long is written once it ends.
pub const HOLD_LINE_MS: u64 = 1_500;
/// The heartbeat's period.
pub const HEARTBEAT_MS: u64 = 5 * 60_000;

/// Pure: whether a hold is long enough to be written, and whether the heartbeat is due.
pub fn hold_worth_a_line(ms: u64) -> bool { ms >= HOLD_LINE_MS }
pub fn heartbeat_due(now: u64, window_start: u64) -> bool { now.saturating_sub(window_start) >= HEARTBEAT_MS }

/// crash_watch.rs's watcher, once a second: follows holds and writes the heartbeat. `command`: the page command in flight.
pub fn tick(command: Option<(String, u64)>) {
    let now = now_ms();
    let outstanding = OUTSTANDING.load(Ordering::Acquire);
    let waiting = if outstanding == 0 { 0 } else { now.saturating_sub(outstanding) };
    let Ok(mut watch) = WATCH.lock() else { return };
    if watch.window_start == 0 { watch.window_start = now; }
    if waiting >= 1_000 {
        if watch.stall.is_none() { watch.stall = Some((outstanding, in_flight(now, command))); }
    } else if let Some((since, what)) = watch.stall.take() {
        let held = now.saturating_sub(since).max(LAST_LATENCY.load(Ordering::Acquire));
        if hold_worth_a_line(held) { crate::log::info(&format!("[core:watch] main thread held {:.1} s ({what})", held as f64 / 1000.0)); }
        // Core 4.0.0 (his 3.5.0 tour, item 27): a hold past 2 s goes to the hang record (and the tour report), never blocking here.
        if super::hang_watch::worth_a_record(held) { super::hang_watch::main_ended(held, what.clone()); }
        if held > watch.slowest.0 { watch.slowest = (held, what); }
    }
    let latency = LAST_LATENCY.load(Ordering::Acquire);
    if latency > watch.slowest.0 && watch.stall.is_none() { watch.slowest = (latency, String::new()); }
    if heartbeat_due(now, watch.window_start) && watch.stall.is_none() {
        let (slowest, what) = std::mem::take(&mut watch.slowest);
        let during = if what.is_empty() { String::new() } else { format!(" ({what})") };
        crate::log::info(&format!("[core:watch] main thread alive: answers in {latency} ms; slowest {slowest} ms in the last 5 min{during}; now {}",
            in_flight(now, None)));
        watch.window_start = now;
    }
}

/// The where-stuck line: the breadcrumb and two samples of the main thread's stack, 300 ms apart. `when`: "5 s" or "before
/// exit 76"; `held_by`: crash_watch's own words for the page command. Waits for the samples at most `budget_ms`.
pub fn where_stuck(when: &str, silent_ms: u64, command: Option<(String, u64)>, budget_ms: u64) {
    let now = now_ms();
    crate::log::warn(&format!("[core:watch] main thread stuck {:.1} s ({when}): {}", silent_ms as f64 / 1000.0, in_flight(now, command)));
    let thread = MAIN_THREAD.load(Ordering::Acquire);
    if thread == 0 { crate::log::warn("[core:watch] main thread's stack: its id isn't known yet"); return; }
    let (send, receive) = std::sync::mpsc::channel();
    let spawned = std::thread::Builder::new().name("main-thread-stack".into()).spawn(move || {
        let first = stack::sample(thread);
        std::thread::sleep(std::time::Duration::from_millis(300));
        let second = stack::sample(thread);
        // Put into words here too: asking Windows a module's name can wait for the loader, which the stuck thread may hold.
        let same = !first.is_empty() && first == second;
        let more = (!same && !second.is_empty()).then(|| stack::words(&second));
        let _ = send.send((same, stack::words(&first), more));
    });
    if spawned.is_err() { return; }
    match receive.recv_timeout(std::time::Duration::from_millis(budget_ms.max(200))) {
        Ok((same, first, second)) => {
            crate::log::warn(&format!("[core:watch] main thread's stack ({}): {first}", if same { "the same twice, 300 ms apart" } else { "moved between two samples" }));
            if let Some(second) = second { crate::log::warn(&format!("[core:watch] main thread's stack, second sample: {second}")); }
        }
        Err(_) => crate::log::warn("[core:watch] main thread's stack couldn't be read in time"),
    }
}

/// Pure: a value from a copied stack, as the copy needs it. One that pointed into the `len` bytes at `from` points to the
/// same place in the copy at `to`; everything else (return addresses, numbers) stays.
#[cfg_attr(not(all(windows, target_arch = "x86_64")), allow(dead_code))]
fn in_copy(value: u64, from: u64, to: u64, len: u64) -> u64 {
    if value >= from && value - from < len { to + (value - from) } else { value }
}

/// Reading another thread's stack (x64 Windows): suspend it, take its registers and a copy of the top of its stack, let it
/// go, then walk the frames in the copy with the unwind tables of the modules it's in. Frames are module + offset; for Windows' own DLLs the nearest exported name too.
#[cfg(all(windows, target_arch = "x86_64"))]
mod stack {
    use std::ffi::c_void;
    use windows_sys::Win32::Foundation::CloseHandle;
    use windows_sys::Win32::System::Diagnostics::Debug::{RtlLookupFunctionEntry, CONTEXT, IMAGE_RUNTIME_FUNCTION_ENTRY, UNWIND_HISTORY_TABLE};
    use windows_sys::Win32::System::Memory::{VirtualQuery, MEMORY_BASIC_INFORMATION};
    use windows_sys::Win32::System::Threading::{OpenThread, ResumeThread, SuspendThread, THREAD_GET_CONTEXT, THREAD_QUERY_LIMITED_INFORMATION, THREAD_SUSPEND_RESUME};

    #[link(name = "kernel32")]
    unsafe extern "system" {
        fn GetThreadContext(thread: *mut c_void, context: *mut CONTEXT) -> i32;
        fn RtlVirtualUnwind(handler_type: u32, image_base: u64, control_pc: u64, function_entry: *const IMAGE_RUNTIME_FUNCTION_ENTRY,
            context: *mut CONTEXT, handler_data: *mut *mut c_void, establisher_frame: *mut u64, context_pointers: *mut c_void) -> *mut c_void;
        fn GetModuleHandleExW(flags: u32, address: *const u16, module: *mut *mut c_void) -> i32;
        fn GetModuleFileNameW(module: *mut c_void, name: *mut u16, size: u32) -> u32;
    }
    const CONTEXT_FULL_AMD64: u32 = 0x0010_000B;
    const FROM_ADDRESS: u32 = 0x4;
    const UNCHANGED_REFCOUNT: u32 = 0x2;
    const MAX_FRAMES: usize = 24;
    /// How much of the stack is copied, and the zeros after it: a frame's own reads never leave the buffer.
    const COPIED: u64 = 128 * 1024;
    const SPARE: u64 = 64 * 1024;

    /// CONTEXT must be 16-byte aligned for GetThreadContext.
    #[repr(C, align(16))]
    struct Aligned(CONTEXT);

    /// The return addresses on the thread's stack, innermost first (empty when it couldn't be read).
    pub fn sample(thread_id: u32) -> Vec<u64> {
        let mut frames = Vec::with_capacity(MAX_FRAMES);
        unsafe {
            let thread = OpenThread(THREAD_GET_CONTEXT | THREAD_SUSPEND_RESUME | THREAD_QUERY_LIMITED_INFORMATION, 0, thread_id);
            if thread.is_null() { return frames; }
            let mut context: Aligned = std::mem::zeroed();
            context.0.ContextFlags = CONTEXT_FULL_AMD64;
            let mut region: MEMORY_BASIC_INFORMATION = std::mem::zeroed();
            // u128s: the copy keeps the stack's own 16-byte alignment (one more for the offset within it).
            let mut copy = vec![0u128; ((COPIED + SPARE) / 16 + 1) as usize];
            let (mut from, mut low, mut length) = (0u64, 0u64, 0u64);
            // Nothing between suspend and resume allocates or takes a lock the main thread could hold.
            let suspended = SuspendThread(thread) != u32::MAX;
            let mut read = suspended && GetThreadContext(thread, &mut context.0) != 0;
            if read {
                from = context.0.Rsp;
                // The committed part of the stack from its pointer up.
                read = VirtualQuery(from as *const c_void, &mut region, std::mem::size_of::<MEMORY_BASIC_INFORMATION>()) != 0;
                if read {
                    length = (region.BaseAddress as u64 + region.RegionSize as u64).saturating_sub(from).min(COPIED) & !7;
                    low = copy.as_mut_ptr() as u64 + (from & 15);
                    std::ptr::copy_nonoverlapping(from as *const u8, low as *mut u8, length as usize);
                }
            }
            if suspended { ResumeThread(thread); }
            CloseHandle(thread);
            if !read || length == 0 || from & 7 != 0 { return frames; }
            // The copy's own pointers into the stack, and the registers', now lead into the copy.
            for word in std::slice::from_raw_parts_mut(low as *mut u64, (length / 8) as usize) { *word = super::in_copy(*word, from, low, length); }
            let registers = &mut context.0;
            for register in [&mut registers.Rsp, &mut registers.Rbp, &mut registers.Rbx, &mut registers.Rsi, &mut registers.Rdi,
                &mut registers.R12, &mut registers.R13, &mut registers.R14, &mut registers.R15] { *register = super::in_copy(*register, from, low, length); }
            let high = low + length;
            let mut history: UNWIND_HISTORY_TABLE = std::mem::zeroed();
            for _ in 0..MAX_FRAMES {
                let pc = context.0.Rip;
                if pc == 0 { break; }
                frames.push(pc);
                let mut image_base = 0u64;
                let entry = RtlLookupFunctionEntry(pc, &mut image_base, &mut history);
                if entry.is_null() {
                    // A leaf function: its return address is at the stack pointer.
                    let rsp = context.0.Rsp;
                    if rsp < low || rsp + 8 > high { break; }
                    context.0.Rip = std::ptr::read_unaligned(rsp as *const u64);
                    context.0.Rsp = rsp + 8;
                } else {
                    let mut handler_data: *mut c_void = std::ptr::null_mut();
                    let mut establisher = 0u64;
                    RtlVirtualUnwind(0, image_base, pc, entry, &mut context.0, &mut handler_data, &mut establisher, std::ptr::null_mut());
                }
                if context.0.Rsp < low || context.0.Rsp >= high { break; }
            }
        }
        frames
    }

    /// One frame in words: "win32u.dll NtUserSetWindowPos+0x14" or "aster.exe +0x1a2b3c".
    fn frame(address: u64) -> String {
        unsafe {
            let mut module = std::ptr::null_mut();
            if GetModuleHandleExW(FROM_ADDRESS | UNCHANGED_REFCOUNT, address as *const u16, &mut module) == 0 { return format!("0x{address:x}"); }
            let mut name = [0u16; 260];
            let length = GetModuleFileNameW(module, name.as_mut_ptr(), name.len() as u32) as usize;
            let path = String::from_utf16_lossy(&name[..length.min(name.len())]);
            let file = path.rsplit('\\').next().unwrap_or(&path).to_owned();
            let offset = address.saturating_sub(module as u64);
            match export_near(module as u64, offset as u32) {
                Some((export, from)) => format!("{file} {export}+0x{:x}", offset as u32 - from),
                None => format!("{file} +0x{offset:x}"),
            }
        }
    }

    /// The exported function at or just before `offset` in a loaded module (its export table, read in place). Only for small
    /// distances, so a far-off export in a module with few exports (Core's own exe) doesn't mislead.
    unsafe fn export_near(base: u64, offset: u32) -> Option<(String, u32)> {
        unsafe {
            let read32 = |at: u64| std::ptr::read_unaligned(at as *const u32);
            let read16 = |at: u64| std::ptr::read_unaligned(at as *const u16);
            if read16(base) != 0x5a4d { return None; } // "MZ"
            let nt = base + read32(base + 0x3c) as u64;
            if read32(nt) != 0x4550 { return None; } // "PE\0\0"
            let optional = nt + 24;
            if read16(optional) != 0x20b { return None; } // PE32+
            let export_rva = read32(optional + 112) as u64;
            let export_size = read32(optional + 116) as u64;
            if export_rva == 0 || export_size == 0 { return None; }
            let directory = base + export_rva;
            let names = read32(directory + 24) as u64;
            let functions = base + read32(directory + 28) as u64;
            let name_table = base + read32(directory + 32) as u64;
            let ordinals = base + read32(directory + 36) as u64;
            if names > 20_000 { return None; }
            let mut best: Option<(u32, u64)> = None;
            for index in 0..names {
                let ordinal = read16(ordinals + index * 2) as u64;
                let rva = read32(functions + ordinal * 4);
                // A forwarder points inside the export directory: no code there.
                if (rva as u64) >= export_rva && (rva as u64) < export_rva + export_size { continue; }
                if rva <= offset && best.is_none_or(|(at, _)| rva > at) { best = Some((rva, base + read32(name_table + index * 4) as u64)); }
            }
            let (rva, name_at) = best?;
            if offset - rva > 0x10000 { return None; }
            let mut bytes = Vec::new();
            for at in 0..96u64 {
                let byte = std::ptr::read_unaligned((name_at + at) as *const u8);
                if byte == 0 { break; }
                bytes.push(byte);
            }
            Some((String::from_utf8_lossy(&bytes).into_owned(), rva))
        }
    }

    pub fn words(frames: &[u64]) -> String {
        if frames.is_empty() { return "couldn't be read".into(); }
        frames.iter().map(|&address| frame(address)).collect::<Vec<_>>().join(" < ")
    }
}

#[cfg(not(all(windows, target_arch = "x86_64")))]
mod stack {
    pub fn sample(_thread_id: u32) -> Vec<u64> { Vec::new() }
    pub fn words(_frames: &[u64]) -> String { "not read on this system".into() }
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn the_breadcrumb_names_the_step_the_command_and_a_held_game() {
        let line = describe(12_500, Some(("Control Center: shown over a game", 10_000)), Some(("guide_state".into(), 3)), Some(4_200));
        assert_eq!(line, "last step Control Center: shown over a game (2.5 s ago), page command guide_state running 3 s, a game held still under the Control Center for 4.2 s");
        assert_eq!(describe(5, None, None, None), "no step yet");
    }

    #[test]
    fn a_copied_stacks_own_pointers_lead_into_the_copy() {
        // 0x9000..0x9100 copied to 0x20000.
        assert_eq!(in_copy(0x9000, 0x9000, 0x20000, 0x100), 0x20000);
        assert_eq!(in_copy(0x90f8, 0x9000, 0x20000, 0x100), 0x200f8);
        assert_eq!(in_copy(0x9100, 0x9000, 0x20000, 0x100), 0x9100, "past what was copied");
        assert_eq!(in_copy(0x8ff8, 0x9000, 0x20000, 0x100), 0x8ff8);
        assert_eq!(in_copy(0x7ff6_1234_5678, 0x9000, 0x20000, 0x100), 0x7ff6_1234_5678, "a return address");
    }

    #[test]
    fn holds_and_heartbeat() {
        assert!(!hold_worth_a_line(1_499));
        assert!(hold_worth_a_line(7_000));
        assert!(!heartbeat_due(HEARTBEAT_MS - 1, 0));
        assert!(heartbeat_due(HEARTBEAT_MS + 10, 10));
    }

    #[test]
    fn beats_clear_only_their_own_wait() {
        let queued = beat_queued();
        beat_ran(queued + 1); // an older beat answering late leaves the newer one waiting
        assert_eq!(OUTSTANDING.load(Ordering::Acquire), queued);
        beat_ran(queued);
        assert_eq!(OUTSTANDING.load(Ordering::Acquire), 0);
        note_game_held(true);
        assert!(GAME_HELD_SINCE.load(Ordering::Acquire) != 0);
        note_game_held(false);
        assert_eq!(GAME_HELD_SINCE.load(Ordering::Acquire), 0);
    }
}
