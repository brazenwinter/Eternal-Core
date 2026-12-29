//! When a game's frames are really presented, seen from outside it: nothing is put in the game, so it counts for any
//! of them, Direct3D 9 to 12, Vulkan and OpenGL, in a window or in exclusive fullscreen, anti-cheat or not.
//!
//! Every present of every program ends in the graphics part of the Windows kernel, which tells whoever listens through
//! Windows' own event tracing: one `Present_Info` event for each frame, with the process, the window and the time. It
//! is where Intel's PresentMon (MIT) looks as well; its source told which event to take, none of its code is here.
//!
//! Listening needs administrator rights, or an account in Windows' «Performance Log Users». Aster tries by itself
//! first. Where Windows refuses, the elevated task of the setup (gog_move.rs) starts a second, hidden aster.exe that
//! only listens and writes the times into a piece of memory Aster made. That task runs once at a time and others need
//! it, so it never waits for the game: it starts the helper and ends. The helper leaves as soon as Aster lets go of
//! that memory, is silent or gone, or the game ends.
use std::path::PathBuf;
use std::sync::{atomic::{AtomicBool, AtomicI64, AtomicU32, AtomicU64, Ordering}, mpsc, Arc};
use std::time::{Duration, Instant};

use crate::launch_curtain::live_process_creation;
use windows_sys::{core::GUID, Win32::{
    Foundation::{CloseHandle, DuplicateHandle, DUPLICATE_SAME_ACCESS, ERROR_ACCESS_DENIED, ERROR_MORE_DATA, ERROR_WMI_INSTANCE_NOT_FOUND, HANDLE, HWND, INVALID_HANDLE_VALUE},
    System::{Diagnostics::Etw::*, Memory::{CreateFileMappingW, MapViewOfFile, UnmapViewOfFile, FILE_MAP_READ, FILE_MAP_WRITE, MEMORY_MAPPED_VIEW_ADDRESS, PAGE_READWRITE}},
}};

/// Microsoft-Windows-DxgKrnl, and what is asked of it: the events about presents, and of those only this one. It comes
/// at the end of each present, once, whatever the graphics API and the way the picture reaches the screen.
const PROVIDER: GUID = GUID::from_u128(0x802ec45a_1e99_4b83_9920_87c98277ba9d);
const PRESENTS: u64 = 0x800_0000;
const ORDINARY: u64 = 1;
const PRESENT_INFO: u16 = 184;

/// Windows hands the events over when a buffer is full, or when asked: numbers are never older than this and a little.
const TURN: Duration = Duration::from_millis(50);
/// Turns without a sign of life, a second and a half, after which the other half is given up.
const SILENCE: u32 = 30;
const PATIENCE: Duration = Duration::from_secs(15);
const REQUEST_AGE: Duration = Duration::from_secs(10);
/// Frames kept, of all the windows of the game together, and how many are ever handed out.
const FRAMES: usize = 8192;
const KEPT: usize = 2048;
/// Followed by the process that owns the session, so that one left by a crash is told from one in use.
const SESSION: &str = "Aster frames ";

/// Windows 11 gave the presents a keyword of their own. On Windows 10 this event only comes with the ordinary ones, as
/// its manifests there say. Asked for there alone: every event asked for costs the game a little, also when the
/// filter then drops it.
fn keywords() -> u64 { if windows_11() { PRESENTS } else { PRESENTS | ORDINARY } }

pub(crate) fn windows_11() -> bool {
    use windows_sys::Win32::System::SystemInformation::OSVERSIONINFOW;
    #[link(name = "ntdll")]
    unsafe extern "system" { fn RtlGetVersion(version: *mut OSVERSIONINFOW) -> i32; }
    let mut version: OSVERSIONINFOW = unsafe { std::mem::zeroed() };
    version.dwOSVersionInfoSize = size_of::<OSVERSIONINFOW>() as u32;
    unsafe { RtlGetVersion(&mut version) };
    version.dwBuildNumber >= 22000
}

fn frequency() -> i64 {
    let mut found = 0;
    unsafe { windows_sys::Win32::System::Performance::QueryPerformanceFrequency(&mut found) };
    found.max(1)
}

#[derive(Clone, Copy, PartialEq, Debug)]
struct Instance { pid: u32, birth: u64 }

impl Instance {
    fn this() -> Option<Self> { let pid = std::process::id(); Some(Self { pid, birth: live_process_creation(pid)? }) }
    fn live(self) -> bool { live_process_creation(self.pid) == Some(self.birth) }

    /// Certainly ended. A process of another account signed in to this PC cannot be opened: that is not a dead one.
    fn gone(self) -> bool {
        use windows_sys::Win32::{Foundation::GetLastError, System::Threading::{OpenProcess, PROCESS_QUERY_LIMITED_INFORMATION}};
        unsafe {
            let process = OpenProcess(PROCESS_QUERY_LIMITED_INFORMATION, 0, self.pid);
            if process.is_null() { return GetLastError() != ERROR_ACCESS_DENIED; }
            CloseHandle(process);
        }
        !self.live()
    }
}

// ---- The memory both halves share -----------------------------------------------------------

/// Nothing yet, listening, or no more frames from there.
const WAITING: u32 = 0;
const LISTENING: u32 = 1;
const OVER: u32 = 2;

#[repr(C)]
struct Frame { tick: AtomicI64, source: AtomicI64 }

/// Zeroed memory is an empty one. Only numbers, and neither half believes them: the helper compares the first two and
/// goes on from `written`, which only ever chooses a place inside `frames`; Aster only ever shows the rest.
#[repr(C)]
struct Board {
    /// Aster's: which request this memory belongs to, zero when the helper must leave; and its sign of life.
    nonce: AtomicU64,
    beat: AtomicU64,
    /// The listener's.
    state: AtomicU32,
    code: AtomicU32,
    pulse: AtomicU64,
    /// Frames written since the start; the last ones are in `frames`, each at its number modulo FRAMES.
    written: AtomicU64,
    frames: [Frame; FRAMES],
}

struct Block { section: HANDLE, view: MEMORY_MAPPED_VIEW_ADDRESS }
unsafe impl Send for Block {}
unsafe impl Sync for Block {}

impl Block {
    fn new() -> Option<Self> {
        Self::map(unsafe { CreateFileMappingW(INVALID_HANDLE_VALUE, std::ptr::null(), PAGE_READWRITE, 0, size_of::<Board>() as u32, std::ptr::null()) })
    }

    /// The helper's half: the piece of memory at `handle` in the table of `parent`, if it holds this very request. With
    /// the access Aster has to it and no more: whatever the handle leads to, nothing is written there that the program
    /// asking could not have written by itself.
    fn of(parent: u32, handle: usize, nonce: u64) -> Option<Self> {
        use windows_sys::Win32::System::Threading::{GetCurrentProcess, OpenProcess, PROCESS_DUP_HANDLE};
        let mut section = std::ptr::null_mut();
        let copied = unsafe {
            let process = OpenProcess(PROCESS_DUP_HANDLE, 0, parent);
            if process.is_null() { return None; }
            let copied = DuplicateHandle(process, handle as HANDLE, GetCurrentProcess(), &mut section, 0, 0, DUPLICATE_SAME_ACCESS);
            CloseHandle(process);
            copied
        };
        if copied == 0 { return None; }
        Self::map(section).filter(|block| nonce != 0 && block.board().nonce.load(Ordering::Acquire) == nonce)
    }

    /// Takes the handle. Anything that is not shared memory, or is too small, is refused by Windows here.
    fn map(section: HANDLE) -> Option<Self> {
        if section.is_null() { return None; }
        let block = Self { section, view: unsafe { MapViewOfFile(section, FILE_MAP_READ | FILE_MAP_WRITE, 0, 0, size_of::<Board>()) } };
        (!block.view.Value.is_null()).then_some(block)
    }

    fn board(&self) -> &Board { unsafe { &*self.view.Value.cast() } }
}

impl Drop for Block {
    fn drop(&mut self) {
        unsafe {
            if !self.view.Value.is_null() { UnmapViewOfFile(self.view); }
            CloseHandle(self.section);
        }
    }
}

// ---- Reading the frames ---------------------------------------------------------------------

impl Board {
    /// Frames of the source that counts, later than `after`, in order. `choice` is the source of the last time.
    fn read(&self, after: i64, asked: i64, choice: &AtomicI64, second: i64, into: &mut Vec<i64>) {
        let written = self.written.load(Ordering::Acquire);
        // The oldest are left out: they may be written over while they are read.
        let oldest = written.saturating_sub(FRAMES as u64 - 512);
        let frame = |number: u64| {
            let frame = &self.frames[number as usize % FRAMES];
            (frame.tick.load(Ordering::Relaxed), frame.source.load(Ordering::Relaxed))
        };
        if written == 0 { return; }
        let recent = frame(written - 1).0.saturating_sub(second);
        // Frames made on two processors can arrive swapped by a moment.
        let enough = recent.min(after).saturating_sub(second / 4);
        let (mut counts, mut found): (Vec<(i64, u32)>, Vec<(i64, i64)>) = Default::default();
        for number in (oldest..written).rev() {
            let (tick, source) = frame(number);
            if tick <= enough { break; }
            if tick > recent {
                match counts.iter_mut().find(|(known, _)| *known == source) { Some((_, count)) => *count += 1, None => counts.push((source, 1)) }
            }
            if tick > after { found.push((tick, source)); }
        }
        let Some(source) = pick(&counts, asked, choice.load(Ordering::Relaxed), root) else { return };
        choice.store(source, Ordering::Relaxed);
        let start = into.len();
        into.extend(found.iter().rev().filter(|(_, other)| *other == source).map(|(tick, _)| *tick));
        if into.len() - start > KEPT { into.drain(start..into.len() - KEPT); }
        into[start..].sort_unstable();
    }

    fn write(&self, number: u64, tick: i64, source: i64) {
        let frame = &self.frames[number as usize % FRAMES];
        frame.source.store(source, Ordering::Relaxed);
        frame.tick.store(tick, Ordering::Relaxed);
        self.written.store(number.wrapping_add(1), Ordering::Release);
    }
}

/// The window a frame belongs to as a whole: some games and most emulators draw in a window inside their own.
fn root(source: i64) -> i64 {
    use windows_sys::Win32::UI::WindowsAndMessaging::{GetAncestor, GA_ROOT};
    if source <= 0 { return source; }
    match window_source(unsafe { GetAncestor(source as usize as HWND, GA_ROOT) } as isize) { 0 => source, root => root }
}

/// A window handle has 32 bits that count, in the event as in Aster.
fn window_source(window: isize) -> i64 { i64::from(window as u32) }

/// Whose frames are counted, from how many each source had in the last second. The window asked for and those inside it
/// come first, the others only when none of these presents. Among equals the busiest, but the one asked for, or the one
/// counted until now, stays as long as it has half as many: the number must not jump between two windows.
fn pick(counts: &[(i64, u32)], asked: i64, before: i64, root: impl Fn(i64) -> i64) -> Option<i64> {
    let whole = root(asked);
    let inside = |source: i64| asked != 0 && (source == asked || root(source) == whole);
    let any = counts.iter().any(|(source, _)| inside(*source));
    let candidates = || counts.iter().filter(|(source, _)| !any || inside(*source));
    let busiest = candidates().max_by_key(|(_, count)| *count)?;
    let holds = |wanted: i64| candidates().any(|(source, count)| *source == wanted && *count * 2 >= busiest.1);
    Some(if holds(asked) { asked } else if holds(before) { before } else { busiest.0 })
}

// ---- Listening ------------------------------------------------------------------------------

/// What Windows wants before the names it writes after it.
#[repr(C)]
struct Properties { head: EVENT_TRACE_PROPERTIES, name: [u16; 1024], file: [u16; 1024] }

fn properties() -> Box<Properties> {
    let mut all: Box<Properties> = Box::new(unsafe { std::mem::zeroed() });
    all.head.Wnode.BufferSize = size_of::<Properties>() as u32;
    all.head.Wnode.Flags = WNODE_FLAG_TRACED_GUID;
    all.head.LoggerNameOffset = std::mem::offset_of!(Properties, name) as u32;
    all.head.LogFileNameOffset = std::mem::offset_of!(Properties, file) as u32;
    all
}

fn wide(text: &str) -> Vec<u16> { text.encode_utf16().chain([0]).collect() }

/// One tracing session. Windows keeps it until it is stopped, even without the program that started it. Always reached
/// by name: once it is stopped by somebody else its handle goes to the next session that starts, of any program.
struct Session { name: Vec<u16> }

impl Session {
    fn start() -> Result<Self, u32> {
        static NUMBER: AtomicU32 = AtomicU32::new(0);
        let owner = Instance::this().ok_or(ERROR_ACCESS_DENIED)?;
        let name = wide(&format!("{SESSION}{} {:x} {}", owner.pid, owner.birth, NUMBER.fetch_add(1, Ordering::Relaxed)));
        let mut all = properties();
        // Times as QueryPerformanceCounter tells them. A second is the least Windows does by itself: `flush` does better.
        all.head.Wnode.ClientContext = 1;
        all.head.FlushTimer = 1;
        // On its own: should Aster ever be too slow to read, no other session of this PC loses an event for it.
        all.head.LogFileMode = EVENT_TRACE_REAL_TIME_MODE | EVENT_TRACE_INDEPENDENT_SESSION_MODE;
        all.head.BufferSize = 16;
        let mut handle = CONTROLTRACE_HANDLE::default();
        let started = unsafe { StartTraceW(&mut handle, name.as_ptr(), &mut all.head) };
        if started != 0 { return Err(started); }
        let session = Self { name };
        // By number in the kernel, before anything is copied. Not by process: Windows then leaves the kernel's own
        // providers out altogether (EVENT_FILTER_TYPE_PID in the documentation of EVENT_FILTER_DESCRIPTOR).
        let mut only: EVENT_FILTER_EVENT_ID = unsafe { std::mem::zeroed() };
        (only.FilterIn, only.Count, only.Events[0]) = (true, 1, PRESENT_INFO);
        let mut filter = EVENT_FILTER_DESCRIPTOR { Ptr: &raw const only as u64, Size: size_of::<EVENT_FILTER_EVENT_ID>() as u32, Type: EVENT_FILTER_TYPE_EVENT_ID };
        let mut asked: ENABLE_TRACE_PARAMETERS = unsafe { std::mem::zeroed() };
        (asked.Version, asked.EnableFilterDesc, asked.FilterDescCount) = (ENABLE_TRACE_PARAMETERS_VERSION_2, &mut filter, 1);
        match unsafe { EnableTraceEx2(handle, &PROVIDER, EVENT_CONTROL_CODE_ENABLE_PROVIDER, TRACE_LEVEL_INFORMATION as u8, keywords(), 0, 0, &asked) } {
            0 => Ok(session),
            code => Err(code),
        }
    }

    fn listen(&mut self, sink: *mut Sink) -> Result<PROCESSTRACE_HANDLE, u32> {
        let mut log: EVENT_TRACE_LOGFILEW = unsafe { std::mem::zeroed() };
        log.LoggerName = self.name.as_mut_ptr();
        log.Anonymous1.ProcessTraceMode = PROCESS_TRACE_MODE_REAL_TIME | PROCESS_TRACE_MODE_EVENT_RECORD | PROCESS_TRACE_MODE_RAW_TIMESTAMP;
        log.Anonymous2.EventRecordCallback = Some(on_event);
        log.Context = sink.cast();
        let trace = unsafe { OpenTraceW(&mut log) };
        if trace.Value == u64::MAX { return Err(unsafe { windows_sys::Win32::Foundation::GetLastError() }); }
        Ok(trace)
    }

    fn control(&self, code: EVENT_TRACE_CONTROL) { unsafe { ControlTraceW(CONTROLTRACE_HANDLE::default(), self.name.as_ptr(), &mut properties().head, code) }; }
}

impl Drop for Session { fn drop(&mut self) { self.control(EVENT_TRACE_CONTROL_STOP); } }

/// Where the events of one session go. Only its own thread uses it.
struct Sink<'a> { game: u32, written: u64, known: Vec<(u32, bool, Instant)>, board: &'a Board }

impl Sink<'_> {
    /// The game's own process, or the one it leaves the drawing to: a game made as a web page (NW.js, Electron)
    /// presents from another copy of its own program, which it started.
    fn ours(&mut self, pid: u32) -> bool {
        if pid == self.game { return true; }
        // A number can go to another program after a while.
        self.known.retain(|(_, _, asked)| asked.elapsed() < Duration::from_secs(30));
        if let Some((_, ours, _)) = self.known.iter().find(|(known, ..)| *known == pid) { return *ours; }
        let ours = crate::game_process::parents().contains(&(pid, self.game))
            && crate::launcher::exe_of(pid).is_some_and(|exe| crate::launcher::exe_of(self.game).is_some_and(|own| own.eq_ignore_ascii_case(&exe)));
        self.known.push((pid, ours, Instant::now()));
        ours
    }
}

unsafe extern "system" fn on_event(record: *mut EVENT_RECORD) {
    let (record, sink) = unsafe { (&*record, &mut *(*record).UserContext.cast::<Sink>()) };
    let header = &record.EventHeader;
    if header.EventDescriptor.Id != PRESENT_INFO || header.ProviderId.data1 != PROVIDER.data1 || record.UserData.is_null() { return; }
    let data = unsafe { std::slice::from_raw_parts(record.UserData.cast::<u8>(), usize::from(record.UserDataLength)) };
    let Some((window, status)) = present(data, header.EventDescriptor.Version, u32::from(header.Flags) & EVENT_HEADER_FLAG_32_BIT_HEADER != 0) else { return };
    // A present the kernel refused never became a picture.
    if status < 0 || !sink.ours(header.ProcessId) { return; }
    // Direct3D 9 in flip mode and programs that compose their own window name none: the process stands for it.
    let source = if window != 0 { window_source(window) } else { -i64::from(header.ProcessId) };
    sink.board.write(sink.written, header.TimeStamp, source);
    sink.written = sink.written.wrapping_add(1);
}

/// The window and the outcome in a Present_Info: hContext u32, hWindow pointer, VidPnSourceId, FlipInterval and Flags
/// u32, ReturnStatus u32, one after the other with nothing between them. The first version, that of the earlier
/// Windows 10, has no FlipInterval.
fn present(data: &[u8], version: u8, narrow: bool) -> Option<(isize, i32)> {
    let number = |at: usize| Some(u32::from_le_bytes(data.get(at..at + 4)?.try_into().ok()?));
    // The upper half of a window handle never counts.
    Some((number(4)? as isize, number(24 - if narrow { 4 } else { 0 } - if version == 0 { 4 } else { 0 })? as i32))
}

/// Counts the frames of `game` into `board` while `more`, asked once in a turn, says so.
fn listen(game: Instance, board: &Board, mut more: impl FnMut() -> bool) -> Result<(), u32> {
    let mut session = Session::start()?;
    let mut sink = Box::new(Sink { game: game.pid, written: board.written.load(Ordering::Acquire), known: Vec::new(), board });
    let trace = session.listen(&mut *sink)?;
    let handle = trace.Value;
    let reader = std::thread::Builder::new().name("Aster frame events".into())
        .spawn(move || unsafe { ProcessTrace(&PROCESSTRACE_HANDLE { Value: handle }, 1, std::ptr::null(), std::ptr::null()) });
    board.state.store(LISTENING, Ordering::Release);
    let mut result = Ok(());
    if let Ok(reader) = &reader {
        while more() {
            if reader.is_finished() { result = Err(ERROR_WMI_INSTANCE_NOT_FOUND); break; }
            session.control(EVENT_TRACE_CONTROL_FLUSH);
        }
    }
    // The reader ends once its session is gone; until then it writes where `sink` points.
    drop(session);
    unsafe { CloseTrace(trace) };
    match reader { Ok(reader) => { let _ = reader.join(); } Err(_) => result = Err(ERROR_ACCESS_DENIED) }
    drop(sink);
    result
}

/// Stops the sessions whose Aster is gone, and those of this one too when `own`. How many others are in use.
fn sweep(own: bool) -> usize {
    let mut all: Vec<Box<Properties>> = (0..64).map(|_| properties()).collect();
    let mut list: Vec<*mut EVENT_TRACE_PROPERTIES> = all.iter_mut().map(|one| &raw mut one.head).collect();
    let mut found = 0;
    if !matches!(unsafe { QueryAllTracesW(list.as_mut_ptr(), list.len() as u32, &mut found) }, 0 | ERROR_MORE_DATA) { return 0; }
    let mut used = 0;
    for one in all.iter().take(found as usize) {
        let name = String::from_utf16_lossy(one.name.split(|unit| *unit == 0).next().unwrap_or_default());
        let Some(owner) = owner_of(&name) else { continue };
        if !owner.gone() && !(own && owner.pid == std::process::id()) { used += 1; continue; }
        unsafe { ControlTraceW(CONTROLTRACE_HANDLE::default(), wide(&name).as_ptr(), &mut properties().head, EVENT_TRACE_CONTROL_STOP) };
    }
    used
}

fn owner_of(session: &str) -> Option<Instance> {
    let mut words = session.strip_prefix(SESSION)?.split(' ');
    Some(Instance { pid: words.next()?.parse().ok()?, birth: u64::from_str_radix(words.next()?, 16).ok()? })
}

/// A session left by an Aster that ended without a word. When Aster starts.
pub(crate) fn clean_up() { sweep(false); }

/// Aster is closing: whatever still listens stops now, not at the next start.
pub(crate) fn leave() { sweep(true); }

// ---- Aster's half ---------------------------------------------------------------------------

struct Shared { block: Block, asked: AtomicI64, choice: AtomicI64, failed: AtomicBool }

pub(crate) struct Meter { shared: Arc<Shared>, stop: Option<mpsc::Sender<()>>, done: mpsc::Receiver<()> }

impl Meter {
    /// Everything that takes time is on a thread of its own; frames come a moment later.
    pub(crate) fn open(pid: u32, birth: u64) -> Option<Self> {
        if pid == 0 || birth == 0 { return None; }
        let shared = Arc::new(Shared { block: Block::new()?, asked: AtomicI64::new(0), choice: AtomicI64::new(0), failed: AtomicBool::new(false) });
        let (stop, stopped) = mpsc::channel();
        let (finished, done) = mpsc::channel();
        let work = shared.clone();
        std::thread::Builder::new().name("Aster frame meter".into()).spawn(move || {
            count(Instance { pid, birth }, &work.block, &stopped);
            work.failed.store(true, Ordering::Release);
            let _ = finished.send(());
        }).ok()?;
        Some(Self { shared, stop: Some(stop), done })
    }

    /// The game's window: its frames are the ones counted, if it is the one that presents them.
    pub(crate) fn look(&self, window: isize) { self.shared.asked.store(window_source(window), Ordering::Relaxed); }

    /// Adds to `into` the time, in ticks of QueryPerformanceCounter, of every frame later than `after`, in order. At
    /// most the last 2048.
    pub(crate) fn stamps(&self, after: i64, into: &mut Vec<i64>) {
        self.shared.block.board().read(after, self.shared.asked.load(Ordering::Relaxed), &self.shared.choice, frequency(), into);
    }

    /// No more numbers will come from here: Windows refused and Aster's task is not there, or the game has ended.
    pub(crate) fn failed(&self) -> bool { self.shared.failed.load(Ordering::Acquire) }
}

impl Drop for Meter {
    /// A session outlives the program that started it: waited for, a moment at most, so that none is left behind when
    /// Aster ends right after this.
    fn drop(&mut self) {
        drop(self.stop.take());
        let _ = self.done.recv_timeout(Duration::from_secs(1));
    }
}

/// A turn has passed and the Meter is still there.
fn wanted(stopped: &mpsc::Receiver<()>) -> bool { stopped.recv_timeout(TURN) == Err(mpsc::RecvTimeoutError::Timeout) }

fn count(game: Instance, block: &Block, stopped: &mpsc::Receiver<()>) {
    // Its number may belong to another program by now.
    if !game.live() { return; }
    match listen(game, block.board(), || wanted(stopped) && game.live()) {
        Ok(()) => {}
        Err(ERROR_ACCESS_DENIED) => through_task(game, block, stopped),
        // By `leave`, when Aster closes, or by somebody else.
        Err(ERROR_WMI_INSTANCE_NOT_FOUND) => crate::log::info("frame meter: its session was stopped"),
        Err(code) => crate::log::warn(&format!("frame meter: Windows did not give the frames (code {code})")),
    }
}

#[derive(serde::Serialize, serde::Deserialize)]
struct Request { nonce: String, aster: u32, aster_birth: u64, block: usize, game: u32, game_birth: u64 }

impl Request {
    /// What the task passes on: numbers, in the order the helper reads them.
    fn arguments(&self) -> Option<[String; 6]> {
        let nonce = u64::from_str_radix(&self.nonce, 16).ok().filter(|nonce| *nonce != 0 && self.nonce.len() == 16)?;
        Some([nonce.to_string(), self.aster.to_string(), self.aster_birth.to_string(), self.block.to_string(), self.game.to_string(), self.game_birth.to_string()])
    }
}

fn exchange_dir() -> Option<PathBuf> { Some(PathBuf::from(std::env::var_os("LOCALAPPDATA")?).join("Aster").join("frames")) }

fn ask(game: Instance, block: &Block, nonce: u64) -> Option<PathBuf> {
    let dir = exchange_dir()?;
    std::fs::create_dir_all(&dir).ok()?;
    let own = Instance::this()?;
    let request = Request { nonce: format!("{nonce:016x}"), aster: own.pid, aster_birth: own.birth, block: block.section as usize, game: game.pid, game_birth: game.birth };
    // Whole at once: a task already at work looks here all the time and would take away half a request.
    let (draft, file) = (dir.join("request.new"), dir.join("request"));
    std::fs::write(&draft, serde_json::to_vec(&request).ok()?).ok()?;
    std::fs::rename(&draft, &file).ok()?;
    if crate::gog_move::run_task() { return Some(file); }
    let _ = std::fs::remove_file(&file);
    None
}

fn through_task(game: Instance, block: &Block, stopped: &mpsc::Receiver<()>) {
    if !matches!(crate::gog_move::availability(), crate::gog_move::Availability::Ready) {
        crate::log::info("frame meter: Windows keeps the frames for administrators and Aster's task is not there");
        return;
    }
    // A helper that ends by itself is started again, but not over and over when it never lasts: after three, a minute later.
    let mut short = 0;
    loop {
        let began = Instant::now();
        if follow(game, block, stopped).is_some() { break; }
        short = if began.elapsed() < Duration::from_secs(60) { short + 1 } else { 0 };
        if short < 3 { continue; }
        short = 0;
        let rest = Instant::now();
        while rest.elapsed() < Duration::from_secs(60) { if !wanted(stopped) || !game.live() { break; } }
        if rest.elapsed() < Duration::from_secs(60) { break; }
    }
    block.board().nonce.store(0, Ordering::Release);
}

/// One helper, from the request to its end. None when it went silent, or left, with the game still there.
fn follow(game: Instance, block: &Block, stopped: &mpsc::Receiver<()>) -> Option<()> {
    use std::hash::{BuildHasher, Hasher};
    let board = block.board();
    let mut hasher = std::collections::hash_map::RandomState::new().build_hasher();
    hasher.write_u32(std::process::id());
    let nonce = hasher.finish().max(1);
    board.code.store(0, Ordering::Release);
    board.state.store(WAITING, Ordering::Release);
    board.nonce.store(nonce, Ordering::Release);
    let began = Instant::now();
    let Some(request) = ask(game, block, nonce) else {
        crate::log::warn("frame meter: the elevated task did not start");
        return Some(());
    };
    let (mut asked, mut pulse, mut silent) = (Instant::now(), 0, 0);
    while wanted(stopped) && game.live() {
        board.beat.fetch_add(1, Ordering::Release);
        match board.state.load(Ordering::Acquire) {
            WAITING if began.elapsed() > PATIENCE => {
                crate::log::warn("frame meter: the elevated task did not answer");
                break;
            }
            // The task runs once at a time and does not queue: asked while another one was ending, it never started.
            WAITING => if asked.elapsed() > Duration::from_millis(1500) && request.exists() {
                asked = Instant::now();
                ask(game, block, nonce);
            },
            LISTENING => {
                let now = board.pulse.load(Ordering::Acquire);
                silent = if now == pulse { silent + 1 } else { 0 };
                pulse = now;
                if silent > SILENCE { return None; }
            }
            _ => {
                let code = board.code.load(Ordering::Acquire);
                // It left because this Aster gave no sign of life for a moment: a PC busy starting a heavy game.
                if code == 0 { return None; }
                crate::log::warn(&format!("frame meter: Windows did not give the frames to the elevated task (code {code})"));
                break;
            }
        }
    }
    let _ = std::fs::remove_file(&request);
    Some(())
}

// ---- The elevated half ----------------------------------------------------------------------

/// One waiting request handed to a helper. False when there is none.
fn serve() -> bool {
    use std::{io::Read, os::windows::process::CommandExt, process::{Command, Stdio}};
    use windows_sys::Win32::System::Threading::{CREATE_BREAKAWAY_FROM_JOB, CREATE_NO_WINDOW};
    let Some(dir) = crate::gog_move::task_folder(exchange_dir()) else { return false };
    let file = dir.join("request");
    let Ok(meta) = std::fs::metadata(&file) else { return false };
    let fresh = meta.modified().ok().and_then(|at| at.elapsed().ok()).is_some_and(|age| age <= REQUEST_AGE);
    let mut text = String::new();
    // Written by anybody: only as much as a request takes.
    let read = std::fs::File::open(&file).is_ok_and(|file| file.take(512).read_to_string(&mut text).is_ok());
    let _ = std::fs::remove_file(&file);
    if !fresh || !read { return false; }
    let Some(arguments) = serde_json::from_str::<Request>(&text).ok().and_then(|request| request.arguments()) else { return true };
    let Ok(exe) = std::env::current_exe() else { return true };
    let start = |flags: u32| Command::new(&exe).arg(HELPER_ARG).args(&arguments).creation_flags(CREATE_NO_WINDOW | flags)
        .stdin(Stdio::null()).stdout(Stdio::null()).stderr(Stdio::null()).spawn().is_ok();
    // Out of the task's own group of processes where Windows lets it. In it, a helper still outlives the task.
    if !start(CREATE_BREAKAWAY_FROM_JOB) { start(0); }
    true
}

/// The elevated task's half. True when the task has nothing left to do.
pub(crate) fn run_task_request() -> bool {
    if !serve() { return false; }
    // Windows starts this task once at a time, and the others that use it ask once and wait: whatever was asked while
    // this one worked is answered here, as in handheld_lenovo.rs.
    let mut last = Instant::now();
    while last.elapsed() < Duration::from_secs(1) {
        if crate::setup_pad::request_waiting() { return false; }
        if serve() || crate::gog_move::run_task_request() || crate::ubisoft_installs::run_task_request() { last = Instant::now(); }
        std::thread::sleep(Duration::from_millis(50));
    }
    !crate::setup_pad::request_waiting()
}

/// Answers while the same task holds a game still under the Control Center, where the frame rate is turned on, or
/// drives a setup, which can take half an hour. Until it is dropped.
pub(crate) struct Beside(Arc<AtomicBool>);

pub(crate) fn beside() -> Option<Beside> {
    let stop = Arc::new(AtomicBool::new(false));
    let ended = stop.clone();
    std::thread::Builder::new().name("frame meter".into()).spawn(move || {
        while !ended.load(Ordering::Acquire) {
            serve();
            std::thread::sleep(Duration::from_millis(100));
        }
    }).ok()?;
    Some(Beside(stop))
}

impl Drop for Beside { fn drop(&mut self) { self.0.store(true, Ordering::Release); } }

pub(crate) const HELPER_ARG: &str = "--frame-meter";

/// The helper's whole life. Any program of this account can have it started, so what it is told only ever chooses whose
/// presents are counted, and into which memory of an Aster that already has the right to write there.
pub(crate) fn run_helper() {
    let numbers: Vec<u64> = std::env::args().skip(2).map_while(|word| word.parse().ok()).collect();
    let &[nonce, aster, aster_birth, handle, game, game_birth] = &numbers[..] else { return };
    let (Ok(aster), Ok(game)) = (u32::try_from(aster), u32::try_from(game)) else { return };
    let (aster, game) = (Instance { pid: aster, birth: aster_birth }, Instance { pid: game, birth: game_birth });
    // Never where ordinary programs can change aster.exe (install_trust.rs), and only for a copy of this same program.
    let own = std::env::current_exe().ok().map(|exe| exe.to_string_lossy().into_owned());
    let same = |pid: u32| crate::launcher::exe_of(pid).is_some_and(|exe| own.as_ref().is_some_and(|own| own.eq_ignore_ascii_case(&exe)));
    if !crate::setup_pad::task_trusted() || !aster.live() || !same(aster.pid) || !game.live() || !same_session(game.pid) { return; }
    let Some(block) = Block::of(aster.pid, handle as usize, nonce) else { return };
    let board = block.board();
    let result = if sweep(false) >= 4 { Err(windows_sys::Win32::Foundation::ERROR_BUSY) } else {
        let (mut beat, mut silent) = (0, 0);
        listen(game, board, || {
            std::thread::sleep(TURN);
            board.pulse.fetch_add(1, Ordering::Release);
            // In turns and not in seconds: after a pause of the whole PC both halves wake up together.
            let now = board.beat.load(Ordering::Acquire);
            silent = if now == beat { silent + 1 } else { 0 };
            beat = now;
            board.nonce.load(Ordering::Acquire) == nonce && silent <= SILENCE && aster.live() && game.live()
        })
    };
    // Another helper may have taken over meanwhile.
    if board.nonce.load(Ordering::Acquire) != nonce { return; }
    if let Err(code) = result { board.code.store(code, Ordering::Release); }
    board.state.store(OVER, Ordering::Release);
}

/// Another account signed in to this PC is none of this one's business.
fn same_session(pid: u32) -> bool {
    use windows_sys::Win32::System::RemoteDesktop::ProcessIdToSessionId;
    let session = |pid: u32| { let mut id = 0; (unsafe { ProcessIdToSessionId(pid, &mut id) } != 0).then_some(id) };
    session(pid).is_some_and(|theirs| session(std::process::id()) == Some(theirs))
}

#[cfg(test)]
mod tests {
    use super::*;

    fn bytes(text: &str) -> Vec<u8> { text.split(' ').map(|byte| u8::from_str_radix(byte, 16).unwrap()).collect() }

    #[test]
    fn the_window_and_the_outcome_are_read_from_real_events() {
        // As Windows 11 (26300) wrote them: Direct3D 11 through a copy, Direct3D 9 in flip mode.
        let copy = bytes("40 06 00 40 3a 07 2b 00 00 00 00 00 ff ff ff ff 01 00 00 00 81 10 01 04 00 00 00 00 80 12 00 40 00 00 00 00 00 13 00 40 00 00 00 00");
        assert_eq!(present(&copy, 1, false), Some((0x2b073a, 0)));
        let flip = bytes("00 00 00 00 00 00 00 00 00 00 00 00 00 00 00 00 00 00 00 00 00 90 00 00 00 00 00 00 40 09 00 40 00 00 00 00 00 00 00 00 00 00 00 00");
        assert_eq!(present(&flip, 1, false), Some((0, 0)));
        // STATUS_GRAPHICS_PRESENT_OCCLUDED: no picture came of it.
        let mut refused = copy.clone();
        refused[24..28].copy_from_slice(&0xC01E_0006u32.to_le_bytes());
        assert!(present(&refused, 1, false).unwrap().1 < 0);
        assert_eq!(present(&copy[..27], 1, false), None);
        assert_eq!(present(&[], 1, true), None);
        // The earlier Windows 10, by its manifest: the same without FlipInterval.
        let first = |event: &[u8]| [&event[..16], &event[20..]].concat();
        assert_eq!(present(&first(&copy), 0, false), Some((0x2b073a, 0)));
        assert!(present(&first(&refused), 0, false).unwrap().1 < 0);
    }

    #[test]
    fn the_window_asked_for_comes_first_and_the_choice_does_not_jump() {
        // 10 is the game's window, 11 one inside it, 20 another program's window of the same game, -7 a process.
        let root = |source: i64| if source == 11 { 10 } else { source };
        assert_eq!(pick(&[(10, 60), (20, 500)], 10, 0, root), Some(10));
        assert_eq!(pick(&[(11, 60), (20, 500)], 10, 0, root), Some(11), "drawn in a window inside");
        assert_eq!(pick(&[(10, 2), (11, 60)], 10, 0, root), Some(11), "the frame around it repaints now and then");
        assert_eq!(pick(&[(10, 58), (11, 60)], 10, 11, root), Some(10));
        assert_eq!(pick(&[(-7, 60)], 10, 0, root), Some(-7), "frames that name no window");
        assert_eq!(pick(&[(20, 60), (30, 61)], 0, 20, root), Some(20));
        assert_eq!(pick(&[(20, 29), (30, 60)], 0, 20, root), Some(30));
        assert_eq!(pick(&[], 10, 20, root), None);
    }

    fn times(board: &Board, after: i64, asked: i64) -> Vec<i64> {
        let mut into = vec![-1];
        board.read(after, asked, &AtomicI64::new(0), 1000, &mut into);
        assert_eq!(into.remove(0), -1, "what was there stays");
        into
    }

    #[test]
    fn frames_come_out_in_order_once_and_never_more_than_the_last_ones() {
        let block = Block::new().unwrap();
        let board = block.board();
        assert!(times(board, 0, 0).is_empty());
        // Two of them arrive swapped.
        for (number, tick) in [100, 110, 130, 120, 140].into_iter().enumerate() { board.write(number as u64, tick, -5); }
        assert_eq!(times(board, 0, 0), [100, 110, 120, 130, 140]);
        assert_eq!(times(board, 120, 0), [130, 140]);
        assert!(times(board, 140, 0).is_empty());
        // Round and round, with another window's frames between them.
        for number in 5..40_000u64 { board.write(number, 1000 + number as i64 * 2, if number % 3 == 0 { -6 } else { -5 }); }
        let found = times(board, 0, 0);
        assert_eq!(found.len(), KEPT);
        assert_eq!(found.last(), Some(&(1000 + 39_998 * 2)));
        assert!(found.windows(2).all(|pair| pair[0] < pair[1]));
        assert!(found.iter().all(|tick| (tick - 1000) / 2 % 3 != 0));
    }

    #[test]
    fn a_session_names_the_process_it_belongs_to() {
        assert_eq!(owner_of("Aster frames 42 1db7 0"), Some(Instance { pid: 42, birth: 0x1db7 }));
        for other in ["Aster frames", "Aster frames 42", "Aster frames x 1 0", "NT Kernel Logger"] { assert_eq!(owner_of(other), None, "{other}"); }
    }

    #[test]
    fn a_session_is_left_over_only_when_its_process_has_certainly_ended() {
        let own = Instance::this().unwrap();
        assert!(!own.gone());
        assert!(Instance { birth: own.birth + 1, ..own }.gone(), "its number went to another");
        assert!(Instance { pid: u32::MAX - 3, birth: 1 }.gone());
    }

    #[test]
    fn a_request_is_six_numbers_and_nothing_else() {
        let request = Request { nonce: "00000000000000ff".into(), aster: 20, aster_birth: 200, block: 1284, game: 30, game_birth: 300 };
        assert_eq!(request.arguments().unwrap().join(" "), "255 20 200 1284 30 300");
        let largest = Request { nonce: "f".repeat(16), aster: u32::MAX, aster_birth: u64::MAX, block: usize::MAX, game: u32::MAX, game_birth: u64::MAX };
        assert!(serde_json::to_vec(&largest).unwrap().len() < 512);
        for nonce in ["", "0000000000000000", "ff", "00000000000000fg"] {
            assert!(Request { nonce: nonce.into(), aster: 20, aster_birth: 200, block: 1284, game: 30, game_birth: 300 }.arguments().is_none(), "{nonce}");
        }
        for text in ["", "{}", r#"{"nonce":"00000000000000ff","aster":-1,"aster_birth":1,"block":1,"game":1,"game_birth":1}"#] {
            assert!(serde_json::from_str::<Request>(text).is_err(), "{text}");
        }
    }

    #[test]
    fn the_memory_is_the_one_aster_made_for_this_request() {
        let own = std::process::id();
        let block = Block::new().unwrap();
        assert!(Block::of(own, block.section as usize, 0).is_none(), "no request yet");
        block.board().nonce.store(77, Ordering::Release);
        let copy = Block::of(own, block.section as usize, 77).expect("the same memory");
        copy.board().write(0, 5, -1);
        assert_eq!(block.board().written.load(Ordering::Acquire), 1);
        assert!(Block::of(own, block.section as usize, 78).is_none());
        assert!(Block::of(own, block.section as usize + 0x4000_0000, 77).is_none());
        // A handle that leads to something else, or to less than a whole board.
        let event = unsafe { windows_sys::Win32::System::Threading::CreateEventW(std::ptr::null(), 0, 0, std::ptr::null()) };
        assert!(Block::of(own, event as usize, 77).is_none());
        unsafe { CloseHandle(event) };
        let small = unsafe { CreateFileMappingW(INVALID_HANDLE_VALUE, std::ptr::null(), PAGE_READWRITE, 0, 4096, std::ptr::null()) };
        assert!(Block::of(own, small as usize, 77).is_none());
        unsafe { CloseHandle(small) };
    }
}
