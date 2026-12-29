//! Frame rate for the Performance widget and the overlay (Core 1.4.0, Vonn's decision 6: "yes to the one-time
//! admin approval for the FPS overlay"; 2.0.0 fix for "after next restart" that never ended).
//!
//! Windows only tells frame times to a tool that listens to its graphics events (ETW), and only to an
//! administrator or a member of the built-in "Performance Log Users" group. 1.4.0's approval added the account
//! to that group, which only counts from a sign-in whose token carries it. On Vonn's PC it never did: Core
//! starts as the Windows shell at sign-in, and the frame-rate reader kept saying "after the next restart"
//! however many restarts followed. The log now says once what this sign-in's token holds (the group, raised
//! rights, the 1.4.0 approval), so the exact reason shows on the TV.
//!
//! 2.0.0 stops depending on the token. The one approval (one UAC prompt) copies Intel's PresentMon, after
//! checking Intel's signature, into %ProgramFiles%\Core Tools (where only administrators can change it) and
//! registers a hidden scheduled task, \Core\PresentMon, that runs it with the rights ETW needs and without a
//! window. Core starts the task while something on screen shows the frame rate (no prompt: the task is the
//! account's own, and Core may only run it, not change it), reads the frame times it writes to
//! %LOCALAPPDATA%\Core\Tools\presentmon-live.csv, and lets it end once nothing asks. No group, no restart.
//! When Core itself runs as administrator, or the 1.4.0 group is in this sign-in, PresentMon runs directly.
//!
//! PresentMon is fetched once from Intel's own GitHub releases (GameTechDev/PresentMon) into
//! %LOCALAPPDATA%\Core\Tools.

use serde::Serialize;
use std::collections::{HashMap, VecDeque};
use std::path::PathBuf;
use std::sync::atomic::{AtomicU64, Ordering};
use std::sync::{LazyLock, Mutex};
use std::time::{Duration, Instant, SystemTime, UNIX_EPOCH};

const RELEASES: &str = "https://api.github.com/repos/GameTechDev/PresentMon/releases/latest";
const SESSION: &str = "CorePresentMon";
/// The scheduled task the approval registers.
const TASK: &str = r"\Core\PresentMon";
/// One run of the task captures this long, then ends by itself (Core starts the next while it still reads).
const TASK_SECONDS: u32 = 300;
/// The capture stops this long after the last reader asked.
const LEASE: Duration = Duration::from_secs(12);
/// Frame times kept per process (a few seconds at high frame rates).
const KEEP: usize = 1200;

static CLIENT: LazyLock<reqwest::Client> = LazyLock::new(|| reqwest::Client::builder()
    .user_agent("Core (Eternal) PresentMon setup")
    .timeout(Duration::from_secs(120))
    .build()
    .unwrap_or_default());

#[derive(Serialize, Clone, Copy, Default)]
#[serde(rename_all = "camelCase")]
pub struct Status {
    /// PresentMon is on this PC.
    pub downloaded: bool,
    /// The approval was given (the account was added to Performance Log Users).
    pub approved: bool,
    /// Frame rates can be read now.
    pub ready: bool,
    /// The capture is running.
    pub running: bool,
    /// How: "task" (Core's scheduled task), "admin" (Core runs as administrator), "group" (1.4.0's group is in
    /// this sign-in); none until the approval.
    pub via: Option<&'static str>,
}

#[derive(Serialize, Clone, Default)]
#[serde(rename_all = "camelCase")]
pub struct Reading {
    pub fps: f64,
    /// The 1% low: the frame rate of the slowest 1% of frames in the last few seconds.
    pub low: f64,
    /// Average frame time in milliseconds.
    pub frame_ms: f64,
    pub pid: u32,
    pub app: String,
    /// Core 3.4.0 (build notes, "Lossless Scaling frames in Core's overlay"): the frame rate LosslessScaling.exe shows while
    /// it makes frames for the game ("60 → 120"). None when it isn't presenting. It may read only with its DXGI capture.
    #[serde(skip_serializing_if = "Option::is_none")]
    pub generated: Option<f64>,
}

/// Lossless Scaling's own program, which presents the frames it makes.
pub fn is_lossless(app: &str) -> bool { app.trim().eq_ignore_ascii_case("losslessscaling.exe") }

struct Frames { app: String, times: VecDeque<(Instant, f64)> }

struct Capture {
    frames: HashMap<u32, Frames>,
    running: bool,
    last_asked: Option<Instant>,
}

static CAPTURE: LazyLock<Mutex<Capture>> = LazyLock::new(|| Mutex::new(Capture { frames: HashMap::new(), running: false, last_asked: None }));
static GENERATION: AtomicU64 = AtomicU64::new(0);

fn folder() -> Option<PathBuf> {
    std::env::var_os("LOCALAPPDATA").map(|root| PathBuf::from(root).join("Core").join("Tools"))
}
fn exe() -> Option<PathBuf> { folder().map(|dir| dir.join("PresentMon.exe")) }
/// 1.4.0's record of the group approval (read only for the log).
fn marker() -> Option<PathBuf> { folder().map(|dir| dir.join("presentmon-approved")) }
/// The copy the task runs, where only administrators can change it.
fn protected_exe() -> Option<PathBuf> {
    std::env::var_os("ProgramFiles").map(|root| PathBuf::from(root).join("Core Tools").join("PresentMon.exe"))
}
/// Where the task writes the frame times.
fn live_csv() -> Option<PathBuf> { folder().map(|dir| dir.join("presentmon-live.csv")) }

#[derive(Clone, Copy, Default)]
struct Token { group: bool, elevated: bool }

/// What this sign-in's token holds: the Performance Log Users group (S-1-5-32-559) and raised rights
/// (S-1-16-12288). Read once; logged once with the 1.4.0 approval record, so the log shows why the group path
/// did or didn't work.
#[cfg(windows)]
fn token() -> Token {
    static TOKEN: LazyLock<Token> = LazyLock::new(|| {
        use std::os::windows::process::CommandExt;
        let system = std::env::var_os("SystemRoot").map(|root| PathBuf::from(root).join("System32").join("whoami.exe"))
            .unwrap_or_else(|| PathBuf::from("whoami"));
        let read = std::process::Command::new(system).args(["/groups", "/fo", "csv", "/nh"])
            .creation_flags(0x0800_0000)
            .output();
        let token = match &read {
            Ok(out) => {
                let text = String::from_utf8_lossy(&out.stdout);
                Token { group: text.contains("S-1-5-32-559"), elevated: text.contains("S-1-16-12288") }
            }
            Err(_) => Token::default(),
        };
        let yes = |value: bool| if value { "yes" } else { "no" };
        crate::log::info(&format!(
            "[core] fps: this sign-in's token: Performance Log Users {}, raised rights {}, 1.4.0 group approval on record {}{}",
            yes(token.group), yes(token.elevated), yes(marker().is_some_and(|path| path.is_file())),
            if read.is_err() { " (whoami didn't run)" } else { "" }));
        token
    });
    *TOKEN
}
#[cfg(not(windows))]
fn token() -> Token { Token::default() }

static TASK_KNOWN: LazyLock<Mutex<Option<(Instant, bool)>>> = LazyLock::new(|| Mutex::new(None));
/// The next status() asks Windows again (after the approval).
fn forget_task_state() { if let Ok(mut known) = TASK_KNOWN.lock() { *known = None; } }

/// Whether the approval's task is registered and its program in place (asked of Windows at most every 20 s).
fn task_ready() -> bool {
    if let Ok(known) = TASK_KNOWN.lock() {
        if let Some((at, value)) = *known { if at.elapsed() < Duration::from_secs(20) { return value; } }
    }
    let value = protected_exe().is_some_and(|path| path.is_file()) && schtasks(&["/Query", "/TN", TASK]);
    if let Ok(mut known) = TASK_KNOWN.lock() { *known = Some((Instant::now(), value)); }
    value
}

/// Runs schtasks.exe without a window; true when it succeeded.
#[cfg(windows)]
fn schtasks(args: &[&str]) -> bool {
    use std::os::windows::process::CommandExt;
    let program = std::env::var_os("SystemRoot").map(|root| PathBuf::from(root).join("System32").join("schtasks.exe"))
        .unwrap_or_else(|| PathBuf::from("schtasks"));
    std::process::Command::new(program).args(args)
        .creation_flags(0x0800_0000)
        .stdin(std::process::Stdio::null()).stdout(std::process::Stdio::null()).stderr(std::process::Stdio::null())
        .status().is_ok_and(|status| status.success())
}
#[cfg(not(windows))]
fn schtasks(_args: &[&str]) -> bool { false }

fn via() -> Option<&'static str> {
    let token = token();
    let downloaded = exe().is_some_and(|path| path.is_file());
    if token.elevated && downloaded { Some("admin") }
    else if task_ready() { Some("task") }
    else if token.group && downloaded { Some("group") }
    else { None }
}

pub fn status() -> Status {
    let downloaded = exe().is_some_and(|path| path.is_file()) || protected_exe().is_some_and(|path| path.is_file());
    let via = via();
    Status { downloaded, approved: via.is_some(), ready: via.is_some(), running: CAPTURE.lock().map(|c| c.running).unwrap_or(false), via }
}

/// Fetches PresentMon's console build from Intel's latest release.
async fn download() -> Result<(), String> {
    let path = exe().ok_or("No place for Core's tools")?;
    if path.is_file() { return Ok(()); }
    let release: serde_json::Value = CLIENT.get(RELEASES).header("Accept", "application/vnd.github+json").send().await
        .map_err(|_| "GitHub didn't answer".to_string())?
        .json().await.map_err(|_| "GitHub's answer was unreadable".to_string())?;
    let asset = release.get("assets").and_then(|assets| assets.as_array()).and_then(|assets| assets.iter().find(|asset| {
        let name = asset.get("name").and_then(|name| name.as_str()).unwrap_or("").to_ascii_lowercase();
        name.starts_with("presentmon") && name.ends_with("x64.exe") && !name.contains("service")
    })).ok_or("No PresentMon download in Intel's release")?;
    let url = asset.get("browser_download_url").and_then(|url| url.as_str()).ok_or("No PresentMon download")?;
    if !url.starts_with("https://github.com/GameTechDev/PresentMon/releases/download/") { return Err("Unexpected download address".into()); }
    let bytes = CLIENT.get(url).send().await.map_err(|_| "The download didn't start".to_string())?
        .bytes().await.map_err(|_| "The download didn't finish".to_string())?;
    if bytes.len() < 100_000 || bytes.len() > 64 * 1024 * 1024 || &bytes[..2] != b"MZ" { return Err("The download isn't a program".into()); }
    let dir = path.parent().ok_or("No place for Core's tools")?;
    std::fs::create_dir_all(dir).map_err(|error| error.to_string())?;
    let partial = path.with_extension("download");
    std::fs::write(&partial, &bytes).map_err(|error| error.to_string())?;
    std::fs::rename(&partial, &path).map_err(|error| error.to_string())?;
    crate::log::info("[core] fps: PresentMon downloaded from Intel's release");
    Ok(())
}

/// The approval's script, run once with raised rights: checks Intel's signature on the download, copies it where
/// only administrators can change it, and registers the hidden task that runs it (in the background session
/// when Windows allows it, otherwise in this sign-in with no window). The account may run the task, not change it.
/// Exit 0: registered for the background session; 2: registered for this sign-in; 3: not signed by Intel.
fn approval_script(staged: &str, live: &str, own: &str) -> String {
    let q = |text: &str| text.replace('\'', "''");
    format!(r#"$ErrorActionPreference = 'Stop'
try {{
  $src = '{staged}'
  $sig = Get-AuthenticodeSignature -LiteralPath $src
  if ($sig.Status -ne 'Valid' -or $sig.SignerCertificate.Subject -notmatch 'Intel') {{ exit 3 }}
  $dir = Join-Path $env:ProgramFiles 'Core Tools'
  New-Item -ItemType Directory -Force -Path $dir | Out-Null
  $exe = Join-Path $dir 'PresentMon.exe'
  Copy-Item -LiteralPath $src -Destination $exe -Force
  $capture = '--output_file "{live}" --no_console_stats --stop_existing_session --session_name {session} --exclude msedgewebview2.exe --exclude dwm.exe --exclude "{own}" --timed {seconds} --terminate_after_timed'
  $id = [System.Security.Principal.WindowsIdentity]::GetCurrent()
  $settings = New-ScheduledTaskSettingsSet -MultipleInstances IgnoreNew -ExecutionTimeLimit (New-TimeSpan -Minutes 15) -AllowStartIfOnBatteries -DontStopIfGoingOnBatteries -Hidden
  $about = 'Core reads game frame rates with Intel PresentMon while its Performance widget or overlay shows them.'
  $code = 0
  try {{
    $principal = New-ScheduledTaskPrincipal -UserId $id.Name -LogonType S4U -RunLevel Highest
    $action = New-ScheduledTaskAction -Execute $exe -Argument $capture
    Register-ScheduledTask -TaskPath '\Core\' -TaskName 'PresentMon' -Action $action -Principal $principal -Settings $settings -Description $about -Force | Out-Null
  }} catch {{
    $principal = New-ScheduledTaskPrincipal -UserId $id.Name -LogonType Interactive -RunLevel Highest
    $console = Join-Path $env:SystemRoot 'System32\conhost.exe'
    $action = New-ScheduledTaskAction -Execute $console -Argument ('--headless "' + $exe + '" ' + $capture)
    Register-ScheduledTask -TaskPath '\Core\' -TaskName 'PresentMon' -Action $action -Principal $principal -Settings $settings -Description $about -Force | Out-Null
    $code = 2
  }}
  $service = New-Object -ComObject Schedule.Service
  $service.Connect()
  $task = $service.GetFolder('\Core').GetTask('PresentMon')
  $task.SetSecurityDescriptor('D:(A;;FA;;;BA)(A;;FA;;;SY)(A;;GRGX;;;' + $id.User.Value + ')', 0)
  exit $code
}} catch {{ exit 1 }}
"#, staged = q(staged), live = q(live), own = q(own), session = SESSION, seconds = TASK_SECONDS)
}

/// The one UAC prompt: the approval's script, waiting for Windows' answer.
#[cfg(windows)]
fn approve_once() -> Result<(), String> {
    use base64::{engine::general_purpose::STANDARD, Engine};
    use std::os::windows::ffi::OsStrExt;
    use windows_sys::Win32::Foundation::{CloseHandle, WAIT_OBJECT_0};
    use windows_sys::Win32::System::Threading::{GetExitCodeProcess, WaitForSingleObject};
    use windows_sys::Win32::UI::Shell::{ShellExecuteExW, SEE_MASK_NOCLOSEPROCESS, SHELLEXECUTEINFOW};
    use windows_sys::Win32::UI::WindowsAndMessaging::SW_HIDE;
    let staged = exe().ok_or("No place for Core's tools")?;
    let live = live_csv().ok_or("No place for Core's tools")?;
    let own = std::env::current_exe().ok().and_then(|path| path.file_name().map(|name| name.to_string_lossy().into_owned()))
        .unwrap_or_else(|| "Core.exe".into());
    let script = approval_script(&staged.to_string_lossy(), &live.to_string_lossy(), &own);
    let utf16: Vec<u8> = script.encode_utf16().flat_map(|unit| unit.to_le_bytes()).collect();
    let wide = |text: &str| std::ffi::OsStr::new(text).encode_wide().chain(std::iter::once(0)).collect::<Vec<u16>>();
    let verb = wide("runas");
    let file = wide("powershell.exe");
    let params = wide(&format!("-NoProfile -NonInteractive -ExecutionPolicy Bypass -WindowStyle Hidden -EncodedCommand {}", STANDARD.encode(utf16)));
    let mut info: SHELLEXECUTEINFOW = unsafe { std::mem::zeroed() };
    info.cbSize = std::mem::size_of::<SHELLEXECUTEINFOW>() as u32;
    info.fMask = SEE_MASK_NOCLOSEPROCESS;
    info.lpVerb = verb.as_ptr();
    info.lpFile = file.as_ptr();
    info.lpParameters = params.as_ptr();
    info.nShow = SW_HIDE;
    if unsafe { ShellExecuteExW(&mut info) } == 0 || info.hProcess.is_null() {
        return Err("Windows didn't give the approval".into());
    }
    let waited = unsafe { WaitForSingleObject(info.hProcess, 120_000) };
    let mut code = 1u32;
    unsafe { GetExitCodeProcess(info.hProcess, &mut code); CloseHandle(info.hProcess); }
    forget_task_state();
    if waited != WAIT_OBJECT_0 { return Err("Windows didn't finish setting it up".into()); }
    match code {
        0 => crate::log::info("[core] fps: frame-rate task registered (background session, no window)"),
        2 => crate::log::info("[core] fps: frame-rate task registered (this sign-in, headless console; the background session was refused)"),
        3 => return Err("PresentMon's download isn't signed by Intel, so Core didn't use it".into()),
        _ => { crate::log::warn(&format!("[core] fps: setting up the frame-rate task failed (code {code})")); return Err("Windows didn't set up the frame-rate reader".into()); }
    }
    Ok(())
}
#[cfg(not(windows))]
fn approve_once() -> Result<(), String> { Err("Frame rates need Windows".into()) }

/// Download, then the approval if it hasn't been given.
pub async fn setup() -> Result<Status, String> {
    download().await?;
    if via().is_none() {
        tauri::async_runtime::spawn_blocking(approve_once).await.map_err(|_| "The approval didn't finish".to_string())??;
    }
    Ok(status())
}

/// Splits one CSV line (PresentMon quotes nothing it writes, but a path may be quoted).
fn fields(line: &str) -> Vec<String> {
    let mut out = Vec::new();
    let mut current = String::new();
    let mut quoted = false;
    for ch in line.chars() {
        match ch {
            '"' => quoted = !quoted,
            ',' if !quoted => out.push(std::mem::take(&mut current)),
            _ => current.push(ch),
        }
    }
    out.push(current);
    out
}

struct Columns { app: usize, pid: usize, ms: usize }

fn columns(header: &str) -> Option<Columns> {
    let names = fields(header);
    let find = |wanted: &[&str]| wanted.iter().find_map(|name| names.iter().position(|column| column.trim().eq_ignore_ascii_case(name)));
    Some(Columns {
        app: find(&["Application"])?,
        pid: find(&["ProcessID"])?,
        ms: find(&["MsBetweenPresents", "MsBetweenDisplayChange", "FrameTime"])?,
    })
}

fn record(columns: &Columns, line: &str) {
    let values = fields(line);
    let (Some(app), Some(pid), Some(ms)) = (values.get(columns.app), values.get(columns.pid), values.get(columns.ms)) else { return };
    let (Ok(pid), Ok(ms)) = (pid.trim().parse::<u32>(), ms.trim().parse::<f64>()) else { return };
    if !(ms.is_finite() && ms > 0.05 && ms < 2000.0) { return; }
    let Ok(mut capture) = CAPTURE.lock() else { return };
    let frames = capture.frames.entry(pid).or_insert_with(|| Frames { app: app.trim().to_string(), times: VecDeque::new() });
    frames.times.push_back((Instant::now(), ms));
    while frames.times.len() > KEEP { frames.times.pop_front(); }
}

/// Starts the capture if nothing runs it (needs `ready`). It ends itself once no one has asked for a while.
fn ensure_running() {
    {
        let Ok(mut capture) = CAPTURE.lock() else { return };
        capture.last_asked = Some(Instant::now());
        if capture.running { return; }
    }
    let way = via();
    let Ok(mut capture) = CAPTURE.lock() else { return };
    if capture.running { return; }
    let Some(way) = way else { return };
    let Some(program) = exe() else { return };
    capture.running = true;
    capture.frames.clear();
    let generation = GENERATION.fetch_add(1, Ordering::Relaxed) + 1;
    drop(capture);
    tauri::async_runtime::spawn(async move {
        let result = if way == "task" { run_task(generation).await } else { run(program, generation).await };
        if let Err(error) = result { crate::log::warn(&format!("[core] fps: PresentMon stopped ({error})")); }
        if let Ok(mut capture) = CAPTURE.lock() {
            if GENERATION.load(Ordering::Relaxed) == generation { capture.running = false; }
        }
    });
}

async fn run(program: PathBuf, generation: u64) -> Result<(), String> {
    use tokio::io::{AsyncBufReadExt, BufReader};
    let own = std::env::current_exe().ok().and_then(|path| path.file_name().map(|name| name.to_string_lossy().into_owned()))
        .unwrap_or_else(|| "Core.exe".into());
    let mut command = tokio::process::Command::new(program);
    command.args(["--output_stdout", "--no_console_stats", "--stop_existing_session", "--session_name", SESSION,
        "--exclude", "msedgewebview2.exe", "--exclude", "dwm.exe", "--exclude", &own])
        .stdout(std::process::Stdio::piped()).stderr(std::process::Stdio::null()).stdin(std::process::Stdio::null())
        .kill_on_drop(true);
    #[cfg(windows)]
    command.creation_flags(0x0800_0000);
    let mut child = command.spawn().map_err(|error| error.to_string())?;
    let stdout = child.stdout.take().ok_or("No output")?;
    let mut lines = BufReader::new(stdout).lines();
    let mut layout: Option<Columns> = None;
    crate::log::info("[core] fps: PresentMon started");
    loop {
        let next = tokio::time::timeout(Duration::from_secs(2), lines.next_line()).await;
        let idle = CAPTURE.lock().map(|capture| capture.last_asked.is_none_or(|at| at.elapsed() > LEASE)).unwrap_or(true);
        if idle || GENERATION.load(Ordering::Relaxed) != generation { break; }
        match next {
            Err(_) => continue,
            Ok(Ok(Some(line))) => match &layout {
                None => layout = columns(&line),
                Some(columns) => record(columns, &line),
            },
            Ok(Ok(None)) | Ok(Err(_)) => break,
        }
    }
    let _ = child.kill().await;
    crate::log::info("[core] fps: PresentMon stopped (nothing shows the frame rate)");
    Ok(())
}

/// Through the approval's task: starts it, reads the frame times it writes as they arrive, starts the next run
/// when one ends, and ends the task once nothing has asked for a while.
async fn run_task(generation: u64) -> Result<(), String> {
    use tokio::io::{AsyncReadExt, AsyncSeekExt};
    let path = live_csv().ok_or("No place for Core's tools")?;
    // Core 3.4.0 (code check N0176): whether the old capture file is really gone. PresentMon also writes nothing while no program
    // presents; its CSV is still open then, removing it fails, and `/Run` with IgnoreNew starts no new run. Reading that same file
    // again from the start replayed old frames as new ones, so the place in the file is kept unless the file went away.
    let clear = |path: &PathBuf| match std::fs::remove_file(path) {
        Ok(()) => true,
        Err(error) => error.kind() == std::io::ErrorKind::NotFound,
    };
    let start = |path: &PathBuf| {
        let cleared = clear(path);
        let started = schtasks(&["/Run", "/TN", TASK]);
        if !started { crate::log::warn("[core] fps: Windows didn't start the frame-rate task"); }
        (started, cleared)
    };
    if !start(&path).0 { forget_task_state(); return Err("the frame-rate task didn't start".into()); }
    crate::log::info("[core] fps: PresentMon started (Core's task)");
    let (mut offset, mut partial, mut layout) = (0u64, String::new(), None::<Columns>);
    let (mut grew, mut started_at) = (Instant::now(), Instant::now());
    loop {
        tokio::time::sleep(Duration::from_millis(250)).await;
        let idle = CAPTURE.lock().map(|capture| capture.last_asked.is_none_or(|at| at.elapsed() > LEASE)).unwrap_or(true);
        if idle || GENERATION.load(Ordering::Relaxed) != generation { break; }
        if let Ok(mut file) = tokio::fs::File::open(&path).await {
            let length = file.metadata().await.map(|meta| meta.len()).unwrap_or(0);
            if length < offset { offset = 0; partial.clear(); layout = None; }
            if length > offset && file.seek(std::io::SeekFrom::Start(offset)).await.is_ok() {
                let mut bytes = Vec::new();
                let read = file.take((length - offset).min(4 * 1024 * 1024)).read_to_end(&mut bytes).await.unwrap_or(0);
                offset += read as u64;
                if read > 0 { grew = Instant::now(); }
                partial.push_str(&String::from_utf8_lossy(&bytes));
                while let Some(end) = partial.find('\n') {
                    let line: String = partial.drain(..=end).collect();
                    let line = line.trim_end_matches(['\r', '\n']);
                    if line.starts_with("Application,") { layout = columns(line); }
                    else if let Some(columns) = &layout { record(columns, line); }
                }
            }
        }
        // A run ends by itself after a few minutes: start the next while frame rates are still wanted.
        if grew.elapsed() > Duration::from_secs(5) && started_at.elapsed() > Duration::from_secs(8) {
            started_at = Instant::now();
            let (started, cleared) = start(&path);
            if started && cleared { offset = 0; partial.clear(); layout = None; }
        }
    }
    if !schtasks(&["/End", "/TN", TASK]) {
        crate::log::info("[core] fps: the frame-rate task ends by itself within a few minutes");
    }
    crate::log::info("[core] fps: PresentMon stopped (nothing shows the frame rate)");
    Ok(())
}

fn summary(frames: &Frames, pid: u32) -> Option<Reading> {
    let now = Instant::now();
    let recent: Vec<f64> = frames.times.iter().filter(|(at, _)| now.duration_since(*at) < Duration::from_millis(1500)).map(|(_, ms)| *ms).collect();
    if recent.len() < 3 { return None; }
    let mut window: Vec<f64> = frames.times.iter().filter(|(at, _)| now.duration_since(*at) < Duration::from_secs(5)).map(|(_, ms)| *ms).collect();
    let average = recent.iter().sum::<f64>() / recent.len() as f64;
    window.sort_by(|a, b| b.partial_cmp(a).unwrap_or(std::cmp::Ordering::Equal));
    let slowest = window.get(window.len() / 100).copied().unwrap_or(average).max(average);
    Some(Reading {
        fps: (1000.0 / average * 10.0).round() / 10.0,
        low: (1000.0 / slowest).round(),
        frame_ms: (average * 10.0).round() / 10.0,
        pid,
        app: frames.app.clone(),
        generated: None,
    })
}

/// The frame rate of the game: the window in front when it presents frames, otherwise the busiest
/// presenter that isn't Core. Asking keeps the capture running.
pub fn reading() -> Option<Reading> {
    ensure_running();
    let front = crate::eternal::procs::foreground_pid();
    let own = std::process::id();
    let capture = CAPTURE.lock().ok()?;
    // Core 3.4.0: Lossless Scaling presents the frames it makes as a program of its own; it is never "the game", and its rate is
    // shown beside the game's.
    let generated = capture.frames.iter().filter(|(_, frames)| is_lossless(&frames.app))
        .filter_map(|(pid, frames)| summary(frames, *pid)).map(|reading| reading.fps).reduce(f64::max);
    let with = |mut reading: Reading| { reading.generated = generated.filter(|made| *made > reading.fps + 1.0); reading };
    if let Some(found) = front.filter(|pid| *pid != own).and_then(|pid| capture.frames.get(&pid).filter(|frames| !is_lossless(&frames.app))
        .and_then(|frames| summary(frames, pid))) {
        return Some(with(found));
    }
    capture.frames.iter().filter(|(pid, frames)| **pid != own && !is_lossless(&frames.app))
        .filter_map(|(pid, frames)| summary(frames, *pid))
        .max_by(|a, b| a.fps.partial_cmp(&b.fps).unwrap_or(std::cmp::Ordering::Equal))
        .map(with)
}

/// Core 2.1.0: whether this process has shown frames in the last second and a half, from a capture that is already
/// running (asking doesn't start PresentMon). Warp's hand-off (first_frame.rs) and the overlay (perf_overlay.rs) read it.
pub fn presenting(pid: u32) -> bool {
    let now = Instant::now();
    CAPTURE.lock().is_ok_and(|capture| capture.running && capture.frames.get(&pid)
        .is_some_and(|frames| frames.times.iter().rev().take(3).filter(|(at, _)| now.duration_since(*at) < Duration::from_millis(1500)).count() >= 3))
}

#[allow(dead_code)]
fn now_secs() -> u64 { SystemTime::now().duration_since(UNIX_EPOCH).map(|d| d.as_secs()).unwrap_or(0) }

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn knows_lossless_scalings_own_program() {
        assert!(is_lossless("LosslessScaling.exe"));
        assert!(is_lossless("losslessscaling.exe "));
        assert!(!is_lossless("Game.exe"));
    }

    #[test]
    fn finds_the_frame_time_column() {
        let header = "Application,ProcessID,SwapChainAddress,PresentRuntime,SyncInterval,PresentFlags,AllowsTearing,PresentMode,FrameType,CPUStartTime,MsBetweenSimulationStart,MsBetweenPresents,MsBetweenDisplayChange";
        let layout = columns(header).unwrap();
        assert_eq!((layout.app, layout.pid, layout.ms), (0, 1, 11));
        assert!(columns("Foo,Bar").is_none());
        assert_eq!(fields("a,\"b,c\",d"), vec!["a", "b,c", "d"]);
    }
}
