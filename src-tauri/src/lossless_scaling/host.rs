//! `aster.exe --lossless-host <Lossless.dll>`: the process the library runs in. It takes one line of JSON per
//! request on its input and answers the same way; when its input closes, or Aster ends in any way, it ends too.

use super::Profile;
use serde::{Deserialize, Serialize};
use std::{
    collections::VecDeque,
    io::{BufRead, BufReader, Write},
    os::windows::{ffi::OsStrExt, io::{AsRawHandle, FromRawHandle, OwnedHandle}, process::CommandExt},
    path::{Path, PathBuf},
    process::{Child, ChildStdin, Command, Stdio},
    sync::{Mutex, OnceLock},
    time::{Duration, Instant},
};
use windows_sys::Win32::{
    Foundation::{HWND, LPARAM, LRESULT, WPARAM},
    System::{
        JobObjects::{AssignProcessToJobObject, CreateJobObjectW, JobObjectExtendedLimitInformation, SetInformationJobObject,
            JOBOBJECT_EXTENDED_LIMIT_INFORMATION, JOB_OBJECT_LIMIT_KILL_ON_JOB_CLOSE},
        LibraryLoader::{GetModuleHandleW, GetProcAddress, LoadLibraryW, SetDllDirectoryW},
        Threading::{CREATE_NO_WINDOW, NORMAL_PRIORITY_CLASS},
    },
    UI::WindowsAndMessaging::{CreateWindowExW, DefWindowProcW, DestroyWindow, DispatchMessageW, GetMessageW, PostMessageW, PostQuitMessage,
        RegisterClassW, TranslateMessage, HWND_MESSAGE, MSG, WM_APP, WNDCLASSW},
};

#[derive(Serialize, Deserialize)]
#[serde(tag = "ask", rename_all = "camelCase")]
enum Request { Apply { profile: Box<Profile>, hdr: bool }, Scale { window: isize }, Stop }

#[derive(Serialize, Deserialize)]
#[serde(tag = "say", rename_all = "camelCase")]
enum Answer { Ready, Failed { reason: String }, Note { text: String }, State { state: i32, size: [i32; 4], error: i32 } }

/// What the library last said, for the process that is running now.
#[derive(Clone, Copy, Default)]
struct Seen { pid: u32, ready: bool, state: i32, size: [i32; 4], error: i32, window: isize }
static SEEN: Mutex<Seen> = Mutex::new(Seen { pid: 0, ready: false, state: 0, size: [0; 4], error: 0, window: 0 });

struct Host { child: Child, input: ChildStdin, _job: OwnedHandle }
static HOST: Mutex<Option<Host>> = Mutex::new(None);

fn seen() -> Seen { *SEEN.lock().unwrap_or_else(|error| error.into_inner()) }
pub(super) fn pid() -> u32 { seen().pid }
pub(super) fn window() -> isize { seen().window }
pub(super) fn error() -> i32 { seen().error }
/// `None` when no process is there for the library.
pub(super) fn state() -> Option<i32> { let seen = seen(); (seen.pid != 0).then_some(seen.state) }

pub(super) fn size() -> Option<String> {
    let Seen { state: 2, size: [width, height, to_width, to_height], .. } = seen() else { return None };
    if width <= 0 || height <= 0 { return None; }
    let from = format!("{width} × {height}");
    Some(if to_width > 0 && to_height > 0 && (to_width, to_height) != (width, height) { format!("{from} → {to_width} × {to_height}") } else { from })
}

fn send(host: &mut Host, request: &Request) -> std::io::Result<()> {
    let mut line = serde_json::to_string(request)?;
    line.push('\n');
    host.input.write_all(line.as_bytes())?;
    host.input.flush()
}

/// Closing this handle ends the process, so it never outlives Aster.
fn job(child: &Child) -> Option<OwnedHandle> {
    unsafe {
        let raw = CreateJobObjectW(std::ptr::null(), std::ptr::null());
        if raw.is_null() { return None; }
        let job = OwnedHandle::from_raw_handle(raw);
        let mut limits = JOBOBJECT_EXTENDED_LIMIT_INFORMATION::default();
        limits.BasicLimitInformation.LimitFlags = JOB_OBJECT_LIMIT_KILL_ON_JOB_CLOSE;
        (SetInformationJobObject(raw, JobObjectExtendedLimitInformation, (&limits as *const JOBOBJECT_EXTENDED_LIMIT_INFORMATION).cast(),
            std::mem::size_of_val(&limits) as u32) != 0 && AssignProcessToJobObject(raw, child.as_raw_handle()) != 0).then_some(job)
    }
}

fn launch(library: &Path) -> Result<Host, String> {
    let program = std::env::current_exe().map_err(|error| error.to_string())?;
    let mut child = Command::new(program).arg("--lossless-host").arg(library)
        .stdin(Stdio::piped()).stdout(Stdio::piped()).stderr(Stdio::null())
        .creation_flags(CREATE_NO_WINDOW | NORMAL_PRIORITY_CLASS).spawn().map_err(|error| error.to_string())?;
    let pid = child.id();
    let parts = (job(&child), child.stdin.take(), child.stdout.take());
    let (Some(job), Some(input), Some(output)) = parts else {
        let _ = child.kill();
        return Err("its process could not be prepared".into());
    };
    *SEEN.lock().unwrap_or_else(|error| error.into_inner()) = Seen { pid, ..Seen::default() };
    let mut host = Host { child, input, _job: job };
    let (tell, ready) = std::sync::mpsc::channel();
    std::thread::spawn(move || {
        for line in BufReader::new(output).lines() {
            let Ok(line) = line else { break };
            let Ok(answer) = serde_json::from_str::<Answer>(&line) else { continue };
            let mut seen = SEEN.lock().unwrap_or_else(|error| error.into_inner());
            if seen.pid != pid { return; }
            match answer {
                Answer::Ready => { seen.ready = true; let _ = tell.send(Ok(())); }
                Answer::Failed { reason } => { let _ = tell.send(Err(reason)); }
                Answer::Note { text } => { drop(seen); crate::log::info(&format!("Lossless Scaling: {text}")); }
                Answer::State { state, size, error } => {
                    (seen.state, seen.size, seen.error) = (state, size, error);
                    drop(seen);
                    crate::log::info(&format!("Lossless Scaling: state={state} size={size:?} error={error}"));
                }
            }
        }
        let mut seen = SEEN.lock().unwrap_or_else(|error| error.into_inner());
        if seen.pid == pid { *seen = Seen::default(); }
    });
    match ready.recv_timeout(Duration::from_secs(4)) {
        Ok(Ok(())) => Ok(host),
        other => {
            let _ = host.child.kill();
            forget(pid);
            Err(match other { Ok(Err(reason)) => reason, _ => "its library did not answer".into() })
        }
    }
}

fn forget(pid: u32) {
    let mut seen = SEEN.lock().unwrap_or_else(|error| error.into_inner());
    if seen.pid == pid { *seen = Seen::default(); }
}

/// Its picture on the screen. None until there is one, whatever the library says about itself.
pub(super) fn picture() -> Option<HWND> {
    use windows_sys::Win32::UI::WindowsAndMessaging::{FindWindowExW, GetWindowThreadProcessId, IsWindowVisible};
    let own = pid();
    if own == 0 { return None; }
    let mut window: HWND = std::ptr::null_mut();
    loop {
        window = unsafe { FindWindowExW(std::ptr::null_mut(), window, windows_sys::w!("LosslessScaling"), std::ptr::null()) };
        if window.is_null() { return None; }
        let mut pid = 0;
        unsafe { GetWindowThreadProcessId(window, &mut pid) };
        if pid == own && unsafe { IsWindowVisible(window) } != 0 { return Some(window); }
    }
}

/// Its process with the library loaded, waiting: it reads and draws nothing until it is asked for a window.
pub(super) fn prepare(library: &Path) -> Result<(), String> { ready(&mut HOST.lock().unwrap_or_else(|error| error.into_inner()), library) }

fn ready(host: &mut Option<Host>, library: &Path) -> Result<(), String> {
    // Its answers have ended: it is on its way out, even where Windows still counts it.
    if let Some(mut gone) = host.take_if(|_| pid() == 0) {
        crate::log::warn("Lossless Scaling: its process had ended by itself");
        let _ = gone.child.kill();
    }
    if let Some(status) = host.as_mut().and_then(|host| host.child.try_wait().ok().flatten()) {
        crate::log::warn(&format!("Lossless Scaling: its process had ended by itself, {status}"));
        *host = None;
    }
    if host.is_none() { *host = Some(launch(library)?); }
    Ok(())
}

/// New choices for the window it has: it takes them when it comes back to it.
pub(super) fn apply(profile: &Profile) -> bool {
    let mut host = HOST.lock().unwrap_or_else(|error| error.into_inner());
    let Some(running) = host.as_mut() else { return false };
    let hdr = crate::display_modes::hdr_on(window());
    crate::log::info(&format!("Lossless Scaling: new settings frames={} flow={} performance={} scaling={} sync={} hdr={hdr}",
        profile.frame_generation, profile.flow_scale, profile.performance, profile.scaling, profile.sync));
    send(running, &Request::Apply { profile: Box::new(profile.clone()), hdr }).is_ok()
}

/// Asks for a window. Called only while the library is off: a second request for the same one turns it off.
pub(super) fn start(library: &Path, profile: &Profile, window: isize) -> Result<(), String> {
    let mut host = HOST.lock().unwrap_or_else(|error| error.into_inner());
    ready(&mut host, library)?;
    let Some(running) = host.as_mut() else { return Err("its process ended".into()) };
    {
        let mut seen = SEEN.lock().unwrap_or_else(|error| error.into_inner());
        (seen.window, seen.error) = (window, 0);
    }
    let hdr = crate::display_modes::hdr_on(window);
    crate::log::info(&format!("Lossless Scaling: asking with frames={} flow={} performance={} scaling={} sync={} hdr={hdr}",
        profile.frame_generation, profile.flow_scale, profile.performance, profile.scaling, profile.sync));
    let asked = send(running, &Request::Apply { profile: Box::new(profile.clone()), hdr })
        .and_then(|()| send(running, &Request::Scale { window }));
    asked.map_err(|error| error.to_string())
}

/// The library puts the screen back by itself when it is asked to end; it is ended for it only when it does not.
pub(super) fn stop() {
    let Some(mut host) = HOST.lock().unwrap_or_else(|error| error.into_inner()).take() else { return };
    let pid = host.child.id();
    if let Some(status) = host.child.try_wait().ok().flatten() {
        crate::log::warn(&format!("Lossless Scaling: its process had ended by itself, {status}"));
        return forget(pid);
    }
    let _ = send(&mut host, &Request::Stop);
    let asked = Instant::now();
    let mut killed = false;
    while host.child.try_wait().ok().flatten().is_none() {
        // One stuck in the graphics driver stays even then: Aster does not wait for it.
        if asked.elapsed() > Duration::from_millis(1700) { break; }
        if !killed && asked.elapsed() > Duration::from_millis(1200) {
            let _ = host.child.kill();
            killed = true;
        }
        std::thread::sleep(Duration::from_millis(5));
    }
    forget(pid);
}

// From here on, inside the separate process.

type OnState = unsafe extern "C" fn(i32, isize, i32, i32, i32, i32, u8, f32, i32);
type Init = unsafe extern "C" fn(OnState) -> bool;
type UnInit = unsafe extern "C" fn();
type Activate = unsafe extern "C" fn(isize) -> bool;
type ApplySettings = unsafe extern "C" fn(
    i32, i32, i32, i32, f32, bool, i32, bool, i32, i32, i32, f32, f32, i32, bool, bool, bool, bool,
    i32, i32, bool, bool, i32, i32, bool, i32, i32, i32, i32, i32, i32, bool, i32);

fn say(answer: &Answer) {
    let Ok(mut line) = serde_json::to_string(answer) else { return };
    line.push('\n');
    let mut output = std::io::stdout().lock();
    let _ = output.write_all(line.as_bytes()).and_then(|()| output.flush());
}

unsafe extern "C" fn on_state(state: i32, _: isize, width: i32, height: i32, to_width: i32, to_height: i32, _: u8, _: f32, error: i32) {
    say(&Answer::State { state, size: [width, height, to_width, to_height], error });
}

/// The numbers the library knows each choice by.
fn numbers(profile: &Profile) -> (i32, i32, i32, i32) {
    let at = |list: &[&str], value: &str| list.iter().position(|known| *known == value).unwrap_or(0) as i32;
    let scaling = at(&super::SCALERS, &profile.scaling);
    let frames = at(&super::FRAMES, &profile.frame_generation);
    let mode = if profile.frame_generation == "LSFG2" { at(&["X2", "X3", "X4"], &profile.older_mode) } else { i32::from(profile.mode == "ADAPTIVE") };
    (scaling, frames, mode, at(&super::SYNC, &profile.sync))
}

/// How it reads the game: Windows Graphics Capture. Andrea, 27 Dec: of the others Desktop Duplication (1) lets go of the
/// game within a second, and GDI (2) crashes it.
const WINDOWS_GRAPHICS_CAPTURE: i32 = 0;

unsafe fn apply_to(apply: ApplySettings, profile: &Profile, hdr: bool) {
    let (scaling, frames, mode, sync) = numbers(profile);
    apply(
        0, 0, scaling, 0, 1.0, false,                       // fitted to the screen, keeping the shape of the picture
        profile.sharpness.clamp(0, 10), false,
        frames, i32::from(profile.performance), mode,
        profile.multiplier.clamp(2, 20) as f32, profile.target.clamp(30, 360) as f32, profile.flow_scale.clamp(25, 100),
        true, false, false, false,                          // the pointer stays inside the game, otherwise as it is
        sync, 3, true, hdr, WINDOWS_GRAPHICS_CAPTURE, 0,
        profile.draw_fps, 0, 0, 0, 0, 0, 0, false, 0,       // graphics card and screen chosen by the library
    );
}

struct Library { requests: Mutex<VecDeque<Request>>, apply: ApplySettings, activate: Activate }
static LIBRARY: OnceLock<Library> = OnceLock::new();
const REQUEST: u32 = WM_APP + 1;
const CLOSED: u32 = WM_APP + 2;

unsafe extern "system" fn on_message(window: HWND, message: u32, wide: WPARAM, long: LPARAM) -> LRESULT {
    match message {
        REQUEST => {
            let Some(library) = LIBRARY.get() else { return 0 };
            loop {
                let next = library.requests.lock().unwrap_or_else(|error| error.into_inner()).pop_front();
                match next {
                    Some(Request::Apply { profile, hdr }) => apply_to(library.apply, &profile, hdr),
                    Some(Request::Scale { window }) => {
                        (library.activate)(window);
                        std::thread::spawn(move || {
                            std::thread::sleep(Duration::from_secs(2));
                            say(&Answer::Note { text: look(window) });
                        });
                    }
                    Some(Request::Stop) => { PostQuitMessage(0); return 0; }
                    None => return 0,
                }
            }
        }
        CLOSED => { PostQuitMessage(0); 0 }
        _ => DefWindowProcW(window, message, wide, long),
    }
}

fn wide(path: &Path) -> Vec<u16> { path.as_os_str().encode_wide().chain([0]).collect() }

/// What is really on the screen: the library says it is on before it has captured anything.
fn look(game: isize) -> String {
    use windows_sys::Win32::{Foundation::RECT, UI::WindowsAndMessaging::{FindWindowW, GetWindow, GetWindowDisplayAffinity, GetWindowLongPtrW,
        GetWindowRect, IsWindowVisible, GWL_EXSTYLE, GW_HWNDNEXT}};
    unsafe {
        let picture = FindWindowW(windows_sys::w!("LosslessScaling"), std::ptr::null());
        if picture.is_null() { return "no window of its own after two seconds".into(); }
        let mut rect: RECT = std::mem::zeroed();
        GetWindowRect(picture, &mut rect);
        let mut affinity = 0u32;
        GetWindowDisplayAffinity(picture, &mut affinity);
        let (mut next, mut above) = (picture, false);
        for _ in 0..1000 {
            next = GetWindow(next, GW_HWNDNEXT);
            if next.is_null() { break; }
            if next as isize == game { above = true; break; }
        }
        format!("its window: visible={} rect={},{},{},{} style={:#x} above={above} affinity={affinity} light={:?}", IsWindowVisible(picture) != 0,
            rect.left, rect.top, rect.right, rect.bottom, GetWindowLongPtrW(picture, GWL_EXSTYLE), light(&rect))
    }
}

/// The darkest and the brightest point of that part of the screen, out of 32 x 18.
unsafe fn light(rect: &windows_sys::Win32::Foundation::RECT) -> Option<(u8, u8)> {
    use windows_sys::Win32::Graphics::Gdi::{CreateCompatibleBitmap, CreateCompatibleDC, DeleteDC, DeleteObject, GetDC, GetDIBits, ReleaseDC,
        SelectObject, SetStretchBltMode, StretchBlt, BITMAPINFO, BITMAPINFOHEADER, BI_RGB, COLORONCOLOR, DIB_RGB_COLORS, SRCCOPY};
    let mut points = [0u8; 32 * 18 * 4];
    let screen = GetDC(std::ptr::null_mut());
    let memory = CreateCompatibleDC(screen);
    let bitmap = CreateCompatibleBitmap(screen, 32, 18);
    let before = SelectObject(memory, bitmap);
    SetStretchBltMode(memory, COLORONCOLOR);
    let copied = StretchBlt(memory, 0, 0, 32, 18, screen, rect.left, rect.top, rect.right - rect.left, rect.bottom - rect.top, SRCCOPY) != 0;
    SelectObject(memory, before);
    let mut info: BITMAPINFO = std::mem::zeroed();
    info.bmiHeader = BITMAPINFOHEADER { biSize: std::mem::size_of::<BITMAPINFOHEADER>() as u32, biWidth: 32, biHeight: -18, biPlanes: 1,
        biBitCount: 32, biCompression: BI_RGB, ..std::mem::zeroed() };
    let read = copied && GetDIBits(memory, bitmap, 0, 18, points.as_mut_ptr().cast(), &mut info, DIB_RGB_COLORS) == 18;
    DeleteObject(bitmap);
    DeleteDC(memory);
    ReleaseDC(std::ptr::null_mut(), screen);
    let brightness = || points.chunks_exact(4).map(|point| point[0].max(point[1]).max(point[2]));
    read.then(|| (brightness().min().unwrap_or(0), brightness().max().unwrap_or(0)))
}

pub(super) fn run() {
    if !crate::shell_ready::same_executable_parent() { return; }
    let failed = |reason: &str| say(&Answer::Failed { reason: format!("{reason} ({})", std::io::Error::last_os_error()) });
    let Some(path) = std::env::args_os().nth(2).map(PathBuf::from) else { return failed("no library given") };
    unsafe {
        use windows_sys::Win32::UI::HiDpi::{SetProcessDpiAwarenessContext, DPI_AWARENESS_CONTEXT_PER_MONITOR_AWARE_V2};
        // Without it the sizes it sees would be the ones of a 96 dpi screen.
        SetProcessDpiAwarenessContext(DPI_AWARENESS_CONTEXT_PER_MONITOR_AWARE_V2);
        // Its runtime and its own settings file are next to it.
        if let Some(folder) = path.parent() {
            let _ = std::env::set_current_dir(folder);
            SetDllDirectoryW(wide(folder).as_ptr());
        }
        let module = LoadLibraryW(wide(&path).as_ptr());
        if module.is_null() { return failed("the library could not be read"); }
        let (Some(init), Some(uninit), Some(activate), Some(apply)) = (
            GetProcAddress(module, c"Init".as_ptr().cast()), GetProcAddress(module, c"UnInit".as_ptr().cast()),
            GetProcAddress(module, c"Activate".as_ptr().cast()), GetProcAddress(module, c"ApplySettings".as_ptr().cast()),
        ) else { return failed("the library is not the one expected") };
        type Any = unsafe extern "system" fn() -> isize;
        let init = std::mem::transmute::<Any, Init>(init);
        let uninit = std::mem::transmute::<Any, UnInit>(uninit);
        let _ = LIBRARY.set(Library {
            requests: Mutex::new(VecDeque::new()),
            apply: std::mem::transmute::<Any, ApplySettings>(apply),
            activate: std::mem::transmute::<Any, Activate>(activate),
        });
        // It captures nothing when it does not recognise Windows 10 2004, and draws black: better not to start.
        if let Some(known) = GetProcAddress(module, c"IsWindowsBuildAtLeast".as_ptr().cast()) {
            let known = std::mem::transmute::<Any, unsafe extern "C" fn(i32) -> bool>(known);
            say(&Answer::Note { text: format!("Windows as its library sees it: 19041={} 26100={}", known(19041), known(26100)) });
            if !known(19041) { return failed("the library does not recognise this Windows"); }
        }
        let instance = GetModuleHandleW(std::ptr::null());
        let class = windows_sys::w!("AsterLosslessHost");
        RegisterClassW(&WNDCLASSW { lpfnWndProc: Some(on_message), hInstance: instance, lpszClassName: class, ..std::mem::zeroed() });
        // Requests go through a window of this thread: a plain thread message would be lost while the library runs its own loop.
        let window = CreateWindowExW(0, class, class, 0, 0, 0, 0, 0, HWND_MESSAGE, std::ptr::null_mut(), instance, std::ptr::null());
        if window.is_null() { return failed("no window for the requests"); }
        // The library sets COM up by itself and refuses a thread where somebody already has.
        if !init(on_state) { return failed("the library did not start"); }
        say(&Answer::Ready);
        let target = window as isize;
        std::thread::spawn(move || {
            for line in BufReader::new(std::io::stdin()).lines() {
                let Ok(line) = line else { break };
                let (Ok(request), Some(library)) = (serde_json::from_str::<Request>(&line), LIBRARY.get()) else { continue };
                library.requests.lock().unwrap_or_else(|error| error.into_inner()).push_back(request);
                PostMessageW(target as HWND, REQUEST, 0, 0);
            }
            PostMessageW(target as HWND, CLOSED, 0, 0);
        });
        let mut message: MSG = std::mem::zeroed();
        while GetMessageW(&mut message, std::ptr::null_mut(), 0, 0) > 0 {
            TranslateMessage(&message);
            DispatchMessageW(&message);
        }
        uninit();
        DestroyWindow(window);
    }
    std::process::exit(0);
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn every_choice_has_the_number_the_library_expects() {
        let profile = |frames: &str, mode: &str, older: &str| Profile { frame_generation: frames.into(), mode: mode.into(), older_mode: older.into(),
            scaling: "Nearest".into(), sync: "DEFAULT".into(), ..Profile::default() };
        assert_eq!(numbers(&profile("LSFG3", "ADAPTIVE", "X4")), (10, 2, 1, 1));
        assert_eq!(numbers(&profile("LSFG2", "ADAPTIVE", "X4")), (10, 3, 2, 1));
        assert_eq!(numbers(&profile("LSFG4", "FIXED", "X2")), (10, 1, 0, 1));
        assert_eq!(numbers(&profile("Off", "FIXED", "X2")).1, 0);
    }

    #[test]
    fn a_request_reads_back_as_it_was_written() {
        let line = serde_json::to_string(&Request::Apply { profile: Box::default(), hdr: true }).unwrap();
        assert!(matches!(serde_json::from_str::<Request>(&line), Ok(Request::Apply { profile, hdr: true }) if *profile == Profile::default()));
        assert!(matches!(serde_json::from_str::<Request>(r#"{"ask":"scale","window":7}"#), Ok(Request::Scale { window: 7 })));
    }
}
