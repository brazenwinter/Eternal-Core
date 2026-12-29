//! Core 1.4.0: rollback on a bad update. When Core updates itself (aster_update.rs), it first keeps the setup of the
//! version it is leaving (downloaded once from that version's own GitHub release, checked against the digest GitHub
//! publishes) and writes down the update. Then two guards watch the new version:
//!
//! - right after the update, a small PowerShell watcher started by the old Core (which is known to work) waits for
//!   the new one to say it started; if no word comes within three minutes, it stops the new copy and runs the kept
//!   setup, which puts the previous version back (Windows asks for permission, as for the update);
//! - at every start, the new version counts its starts before its screen came up; on the third start without one,
//!   it rolls back the same way.
//!
//! The old version then says what happened in Activities, and the release that failed isn't offered again. Only
//! updates made by Core 1.4.0 or later can roll back (1.3.0 doesn't keep its setup).

use serde::{Deserialize, Serialize};
use std::path::PathBuf;

#[derive(Serialize, Deserialize, Default, Clone, Debug)]
#[serde(rename_all = "camelCase", default)]
struct Record {
    from: String,
    to: String,
    setup: Option<PathBuf>,
    /// Starts of `to` that never reached its screen.
    starts: u32,
    /// "pending", "confirmed", "rolling-back", "rolled-back", "failed", "abandoned".
    state: String,
    at: i64,
}

fn folder() -> PathBuf { crate::paths::get().cache().join("Core Rollback") }
fn record_path() -> PathBuf { folder().join("update.json") }
fn started_file(version: &str) -> PathBuf { folder().join(format!("started-{version}.ok")) }
fn result_file() -> PathBuf { folder().join("rollback-result.txt") }
fn kept_setup(version: &str) -> PathBuf { folder().join(format!("Core-Setup-{version}.exe")) }

fn read() -> Option<Record> {
    let bytes = std::fs::read(record_path()).ok()?;
    serde_json::from_slice(&bytes).ok()
}

fn write(record: &Record) {
    let _ = std::fs::create_dir_all(folder());
    if let Ok(bytes) = serde_json::to_vec_pretty(record) {
        let tmp = record_path().with_extension("json.tmp");
        if std::fs::write(&tmp, bytes).is_ok() { let _ = std::fs::rename(tmp, record_path()); }
    }
}

/// A version written the way releases are tagged: digits and dots only.
fn plain_version(text: &str) -> bool {
    !text.is_empty() && text.len() <= 20 && text.chars().all(|c| c.is_ascii_digit() || c == '.')
}

/// The setup of `version`, from its own release on GitHub.
#[cfg(windows)]
async fn fetch_setup(version: &str) -> Option<PathBuf> {
    use futures::StreamExt;
    use sha2::{Digest, Sha256};
    use tokio::io::AsyncWriteExt;
    #[derive(Deserialize)]
    struct Asset { name: String, browser_download_url: String, size: u64, #[serde(default)] digest: Option<String> }
    #[derive(Deserialize)]
    struct Release { #[serde(default)] assets: Vec<Asset> }
    if !plain_version(version) { return None; }
    let client = reqwest::Client::builder().user_agent(format!("Core/{version} (rollback)"))
        .connect_timeout(std::time::Duration::from_secs(10)).build().ok()?;
    let address = format!("https://api.github.com/repos/{}/releases/tags/v{version}", super::UPDATE_REPOSITORY);
    let release: Release = client.get(address).header("Accept", "application/vnd.github+json")
        .timeout(std::time::Duration::from_secs(20)).send().await.ok()?.error_for_status().ok()?.json().await.ok()?;
    let asset = release.assets.into_iter().find(|asset| {
        let name = asset.name.to_ascii_lowercase();
        name.ends_with(".exe") && name.contains("setup")
    })?;
    let expected = asset.digest.as_deref().and_then(|digest| digest.strip_prefix("sha256:")).map(str::to_ascii_lowercase)?;
    let target = kept_setup(version);
    let partial = target.with_extension("part");
    tokio::fs::create_dir_all(folder()).await.ok()?;
    // Core 3.4.0: 45 s without data ends the fetch (before_update goes on without a kept setup) instead of
    // holding the update for good.
    const IDLE: std::time::Duration = std::time::Duration::from_secs(45);
    let response = tokio::time::timeout(IDLE, client.get(&asset.browser_download_url).send()).await.ok()?.ok()?.error_for_status().ok()?;
    let mut file = tokio::fs::File::create(&partial).await.ok()?;
    let mut hash = Sha256::new();
    let mut received = 0u64;
    let mut stream = response.bytes_stream();
    loop {
        let Ok(next) = tokio::time::timeout(IDLE, stream.next()).await else {
            crate::log::warn(&format!("[core:update] rollback: the setup of {version} stopped arriving; the update goes on without it"));
            drop(file);
            let _ = tokio::fs::remove_file(&partial).await;
            return None;
        };
        let Some(chunk) = next else { break };
        let Ok(chunk) = chunk else { let _ = tokio::fs::remove_file(&partial).await; return None };
        hash.update(&chunk);
        if file.write_all(&chunk).await.is_err() { let _ = tokio::fs::remove_file(&partial).await; return None; }
        received += chunk.len() as u64;
    }
    let _ = file.flush().await;
    drop(file);
    let digest = hash.finalize().iter().map(|byte| format!("{byte:02x}")).collect::<String>();
    if received != asset.size || digest != expected {
        crate::log::warn(&format!("[core:update] rollback: the setup of {version} didn't match its digest"));
        let _ = tokio::fs::remove_file(&partial).await;
        return None;
    }
    tokio::fs::rename(&partial, &target).await.ok()?;
    crate::log::info(&format!("[core:update] rollback: kept the setup of {version}"));
    Some(target)
}

#[cfg(not(windows))]
async fn fetch_setup(_version: &str) -> Option<PathBuf> { None }

/// Before Core installs `to` over `from` (one line in aster_update.rs): settings kept, the setup of `from` kept, the
/// update written down.
pub async fn before_update(from: &str, to: &str) {
    let (from_owned, to_owned) = (from.to_owned(), to.to_owned());
    let _ = tauri::async_runtime::spawn_blocking(move || super::backup::before_update(&from_owned, &to_owned)).await;
    let kept = kept_setup(from);
    let setup = if kept.is_file() { Some(kept) } else { fetch_setup(from).await };
    if setup.is_none() { crate::log::warn(&format!("[core:update] rollback: no setup of {from} to go back to; this update can't roll back")); }
    let _ = std::fs::remove_file(started_file(to));
    let _ = std::fs::remove_file(result_file());
    write(&Record { from: from.into(), to: to.into(), setup, starts: 0, state: "pending".into(), at: crate::model::now() });
}

// Core 3.0.0 (R2): the watcher never ends the sign-in launcher or one of Core's helpers, ends only the new Core by the
// id and start time it wrote down at its own start (`write_pid`), and never asks for administrator approval while
// nothing is on screen: it waits for the desktop first (the sign-in launcher or the recovery helper brings it back
// once that Core is gone), and if a later start of the new Core works meanwhile, nothing is rolled back. Every step
// is a `[core:update]` line in aster.log. 2.5.0's watcher ended every process whose path read Core.exe, which took
// the renamed sign-in launcher with it after an update and left a gray screen.
const WATCHER: &str = r#"param([int]$OldPid, [string]$Started, [string]$Setup, [string]$Progress, [string]$Exe, [string]$Mode, [string]$Result, [int]$Seconds, [string]$PidFile, [string]$Log, [string]$TestList, [string]$Record, [string]$OnlyWhile)
# Core's rollback watcher (src-tauri/src/eternal/rollback.rs): waits for the updated Core to say it started, and puts
# the previous version back if it never does.
$ErrorActionPreference = 'SilentlyContinue'
# The sign-in launcher and Core's helpers share Core's path; none of them is ever ended or counted as Core.
$Helpers = '(^|\s)"?--(shell|recover-desktop-on-exit|restore-[a-z-]+|relaunch-after|gaming-background|launch-audio|setup-pad|install-windows-updates|request-existing-desktop)"?(\s|$)'
function Note([string]$Text) {
  if ($Log) { Add-Content -LiteralPath $Log -Value ('{0} INFO  [core:update] rollback watcher: {1}' -f [DateTimeOffset]::UtcNow.ToUnixTimeSeconds(), $Text) }
}
# From a list of processes (Id, Start as file time, CommandLine): the ids to end. Only the one Core wrote down, with
# the same start time (an id Windows gave to another process since doesn't count), and never a helper or the launcher.
function Select-Targets($List, [int]$WantId, [long]$WantStart) {
  @($List | Where-Object {
    [int]$_.Id -eq $WantId -and [Math]::Abs([long]$_.Start - $WantStart) -le 20000 -and ([string]$_.CommandLine) -notmatch $Helpers
  } | ForEach-Object { [int]$_.Id })
}
# A Core (not the launcher, not a helper) runs from this path.
function Test-CoreRunning($List) {
  @($List | Where-Object { $_.Path -and ($_.Path -ieq $Exe) -and ([string]$_.CommandLine) -notmatch $Helpers }).Count -gt 0
}
# Core 3.4.0: this watcher acts only while the update's record is still in the state it was started for. The watcher
# from the update itself stops once a later start has begun rolling back (that start runs its own), so two never both
# end Core and run the old setup.
function Test-StillOurs {
  if (-not $Record -or -not $OnlyWhile) { return $true }
  try { return ([string](Get-Content -LiteralPath $Record -Raw | ConvertFrom-Json).state -eq $OnlyWhile) } catch { return $true }
}
function Get-Listed {
  Get-CimInstance Win32_Process | Where-Object { $_.ExecutablePath } | ForEach-Object {
    [pscustomobject]@{ Id = [int]$_.ProcessId; Path = [string]$_.ExecutablePath; CommandLine = [string]$_.CommandLine;
      Start = $(if ($_.CreationDate) { $_.CreationDate.ToFileTimeUtc() } else { 0 }) }
  }
}
if ($TestList) {
  $test = Get-Content -LiteralPath $TestList -Raw | ConvertFrom-Json
  $Exe = [string]$test.exe
  $ids = Select-Targets $test.list ([int]$test.wantId) ([long]$test.wantStart)
  $running = Test-CoreRunning $test.list
  Set-Content -LiteralPath $Result -Value (($ids -join ',') + ';' + $running)
  exit 0
}
Add-Type -Namespace CoreRollback -Name Shell -MemberDefinition '[System.Runtime.InteropServices.DllImport("user32.dll")] public static extern System.IntPtr GetShellWindow();'
function Test-Desktop { try { [CoreRollback.Shell]::GetShellWindow() -ne [IntPtr]::Zero } catch { $false } }
if ($OldPid -gt 0) { Wait-Process -Id $OldPid -Timeout 900 }
$deadline = (Get-Date).AddSeconds($Seconds)
while ((Get-Date) -lt $deadline) {
  if (Test-Path -LiteralPath $Started) { exit 0 }
  Start-Sleep -Seconds 2
}
if (Test-Path -LiteralPath $Started) { exit 0 }
if (-not (Test-StillOurs)) { Note 'another start is handling this update; this watcher stops'; exit 0 }
if (-not (Test-Path -LiteralPath $Setup)) { Set-Content -LiteralPath $Result -Value 'failed no-setup'; Note 'no setup to go back to'; exit 1 }
Note "the new Core didn't say it started in $Seconds s"
$wanted = $(if (Test-Path -LiteralPath $PidFile) { (Get-Content -LiteralPath $PidFile -Raw).Trim() -split '\s+' } else { @() })
if ($wanted.Count -ge 2) {
  $targets = Select-Targets (Get-Listed) ([int]$wanted[0]) ([long]$wanted[1])
  if ($targets.Count -gt 0) {
    foreach ($id in $targets) { Stop-Process -Id $id -Force }
    Note ('ended the new Core (pid ' + ($targets -join ',') + '), nothing else')
  } else { Note 'the new Core is no longer running; nothing to end' }
} else { Note "the new Core never wrote down its id; nothing ended" }
# Never an approval prompt with nothing on screen: wait for the desktop.
$screen = (Get-Date).AddMinutes(15)
$waited = $false
while (-not (Test-Desktop)) {
  if (-not $waited) { Note 'waiting for the desktop before asking to put the previous version back'; $waited = $true }
  if (Test-Path -LiteralPath $Started) { Set-Content -LiteralPath $Result -Value 'not-needed'; Note 'a later start of the new Core worked; nothing rolled back'; exit 0 }
  if ((Get-Date) -gt $screen) { Set-Content -LiteralPath $Result -Value 'failed no-screen'; Note 'no desktop came in 15 minutes; nothing rolled back'; exit 1 }
  Start-Sleep -Seconds 2
}
if (Test-Path -LiteralPath $Started) { Set-Content -LiteralPath $Result -Value 'not-needed'; Note 'a later start of the new Core worked; nothing rolled back'; exit 0 }
if (-not (Test-StillOurs)) { Note 'another start is handling this update; this watcher stops'; exit 0 }
Note 'the desktop is on screen: asking Windows to run the previous setup'
Start-Sleep -Seconds 2
$run = Start-Process -FilePath $Setup -ArgumentList @('--update', $Progress) -Verb RunAs -Wait -PassThru
if ($run -and ($run.ExitCode -eq 0 -or $run.ExitCode -eq 3010)) { Set-Content -LiteralPath $Result -Value 'ok'; Note 'the previous version is back' }
else { $why = $(if ($run) { $run.ExitCode } else { 'declined' }); Set-Content -LiteralPath $Result -Value ('failed ' + $why); Note ('the previous setup did not finish (' + $why + ')') }
Start-Sleep -Seconds 4
if (-not (Test-CoreRunning (Get-Listed))) {
  $start = $(if ($Mode -and $Mode -ne 'none') { $Mode } else { '--gaming-mode' })
  Note "starting Core ($start)"
  Start-Process -FilePath $Exe -ArgumentList $start
}
"#;

fn pid_file(version: &str) -> PathBuf { folder().join(format!("core-{version}.pid")) }

/// This process's start time as a Windows file time, the way the watcher reads it back.
#[cfg(windows)]
fn started_at() -> Option<u64> {
    use windows_sys::Win32::Foundation::FILETIME;
    use windows_sys::Win32::System::Threading::{GetCurrentProcess, GetProcessTimes};
    let mut created = FILETIME { dwLowDateTime: 0, dwHighDateTime: 0 };
    let (mut exit, mut kernel, mut user) = (created, created, created);
    if unsafe { GetProcessTimes(GetCurrentProcess(), &mut created, &mut exit, &mut kernel, &mut user) } == 0 { return None; }
    Some((u64::from(created.dwHighDateTime) << 32) | u64::from(created.dwLowDateTime))
}

#[cfg(not(windows))]
fn started_at() -> Option<u64> { None }

/// The new version writes down its own process id and start time, so the watcher ends this Core and nothing else.
fn write_pid(version: &str) {
    let Some(start) = started_at() else { return };
    let _ = std::fs::create_dir_all(folder());
    let tmp = pid_file(version).with_extension("pid.tmp");
    if std::fs::write(&tmp, format!("{} {start}", std::process::id())).is_ok() { let _ = std::fs::rename(tmp, pid_file(version)); }
}

/// Starts the watcher. `old_pid`: the Core it waits for to end first (0: none); `seconds`: how long the new one has
/// to say it started.
#[cfg(windows)]
fn watch(record: &Record, old_pid: u32, seconds: u32, mode: &str) -> bool {
    use base64::Engine;
    use std::os::windows::process::CommandExt;
    let Some(setup) = record.setup.as_ref().filter(|setup| setup.is_file()) else { return false };
    let Ok(exe) = std::env::current_exe() else { return false };
    let script = folder().join("watch.ps1");
    if std::fs::create_dir_all(folder()).is_err() || std::fs::write(&script, WATCHER).is_err() { return false; }
    let progress = folder().join("rollback-progress.txt");
    let place = base64::engine::general_purpose::STANDARD.encode(progress.to_string_lossy().as_bytes());
    let mut command = std::process::Command::new("powershell.exe");
    command.args(["-NoProfile", "-NonInteractive", "-ExecutionPolicy", "Bypass", "-WindowStyle", "Hidden", "-File"])
        .arg(&script)
        .arg("-OldPid").arg(old_pid.to_string())
        .arg("-Started").arg(started_file(&record.to))
        .arg("-Setup").arg(setup)
        .arg("-Progress").arg(place)
        .arg("-Exe").arg(&exe)
        .arg("-Mode").arg(if mode.is_empty() { "none" } else { mode })
        .arg("-Result").arg(result_file())
        .arg("-Seconds").arg(seconds.to_string())
        .arg("-PidFile").arg(pid_file(&record.to))
        .arg("-Log").arg(crate::paths::get().logs().join("aster.log"))
        .arg("-Record").arg(record_path())
        .arg("-OnlyWhile").arg(&record.state);
    // No window, and away from any job Core runs in, so the watcher outlives it.
    const NO_WINDOW: u32 = 0x0800_0000;
    const BREAKAWAY: u32 = 0x0100_0000;
    let started = command.creation_flags(NO_WINDOW | BREAKAWAY).spawn()
        .or_else(|_| command.creation_flags(NO_WINDOW).spawn());
    let watcher = if crate::shell_mode::launched_as_shell() { ", under the sign-in launcher" } else { "" };
    match started {
        Ok(_) => {
            crate::log::info(&format!("[core:update] rollback: watching Core {} ({seconds} s{watcher}); it ends only that Core, by its id, and asks for approval only with the desktop on screen", record.to));
            true
        }
        Err(error) => { crate::log::warn(&format!("[core:update] rollback: watcher not started: {error}")); false }
    }
}

#[cfg(not(windows))]
fn watch(_record: &Record, _old_pid: u32, _seconds: u32, _mode: &str) -> bool { false }

fn restart_mode() -> &'static str {
    #[cfg(windows)]
    {
        if crate::shell_mode::launched_as_shell() { return ""; }
        if crate::gaming_mode::active() { "--gaming-mode" } else { "--desktop-mode" }
    }
    #[cfg(not(windows))]
    { "" }
}

/// As the old Core restarts into the new one (one line in aster_update.rs's `restart`): the watcher takes over.
pub fn arm() {
    let Some(record) = read().filter(|record| record.state == "pending") else {
        crate::log::info("[core:update] rollback: nothing to watch (no pending update on record)");
        return;
    };
    watch(&record, std::process::id(), 180, restart_mode());
}

/// At start, before anything else (lib.rs, through backup's hook): counts a start of a new version that never got
/// its screen up, rolls back on the third, and tells the old version what happened.
pub fn on_start(version: &str) {
    let Some(mut record) = read() else { return };
    if let Ok(result) = std::fs::read_to_string(result_file()) {
        let _ = std::fs::remove_file(result_file());
        let result = result.trim().to_owned();
        if record.state == "pending" || record.state == "rolling-back" {
            if result == "not-needed" {
                record.state = "confirmed".into();
                crate::log::info(&format!("[core:update] rollback: a later start of Core {} worked, so nothing was rolled back", record.to));
            } else if result == "ok" && version == record.from {
                record.state = "rolled-back".into();
                crate::log::warn(&format!("[core:update] rollback: Core {} didn't start, so {} was put back", record.to, record.from));
                super::backup::note(format!("Core {} didn't start properly, so I put {} back. I won't offer {} again.", record.to, record.from, record.to));
            } else if result != "ok" {
                record.state = "failed".into();
                crate::log::warn(&format!("[core:update] rollback: couldn't put {} back ({result})", record.from));
                super::backup::note(format!("Core {} had trouble starting, and I couldn't put {} back. Reinstalling Core will fix it.", record.to, record.from));
            }
            write(&record);
        }
    }
    if record.state != "pending" { return; }
    if version != record.to {
        if version != record.from { record.state = "abandoned".into(); write(&record); }
        return;
    }
    if started_file(version).exists() { record.state = "confirmed".into(); write(&record); return; }
    write_pid(version);
    record.starts += 1;
    write(&record);
    if record.starts >= 3 {
        crate::log::warn(&format!("[core:update] rollback: Core {version} started {} times without its screen; rolling back", record.starts));
        // Written down before the watcher starts: it ends this very Core, maybe before a later write could land.
        record.state = "rolling-back".into();
        write(&record);
        if !watch(&record, 0, 0, restart_mode()) { record.state = "pending".into(); write(&record); }
    }
}

/// The screen is up and has stayed up: this version works.
pub fn confirm(version: &str) {
    let _ = std::fs::create_dir_all(folder());
    let _ = std::fs::write(started_file(version), b"ok");
    let Some(mut record) = read() else { return };
    if record.state == "pending" && record.to == version {
        record.state = "confirmed".into();
        write(&record);
        crate::log::info(&format!("[core:update] rollback: Core {version} started fine"));
    }
}

/// A release that had to be rolled back isn't offered again (one line in aster_update.rs's `check`).
pub fn refused(version: &str) -> bool {
    read().is_some_and(|record| record.state == "rolled-back" && record.to == version)
}

/// Once this version works: keeps its own setup for the next update (fetched quietly, once), and lets the older
/// setups Core kept go (they're Core's own downloads in its cache, never anything of the player's).
pub async fn keep_current(version: String) {
    if !plain_version(&version) { return; }
    tokio::time::sleep(std::time::Duration::from_secs(300)).await;
    if !kept_setup(&version).is_file() && fetch_setup(&version).await.is_none() { return; }
    let current = kept_setup(&version);
    if let Ok(entries) = std::fs::read_dir(folder()) {
        for entry in entries.flatten() {
            let path = entry.path();
            let name = entry.file_name().to_string_lossy().into_owned();
            if path != current && name.starts_with("Core-Setup-") && (name.ends_with(".exe") || name.ends_with(".part")) {
                let _ = std::fs::remove_file(path);
            }
        }
    }
}

#[cfg(test)]
mod tests {
    /// The watcher's own choice, run in Windows PowerShell on a made-up process list: only the Core that wrote its id
    /// down, with the same start time, is ended; the sign-in launcher and Core's helpers never are, though they all
    /// share Core's path.
    #[cfg(windows)]
    #[test]
    fn the_watcher_ends_only_the_new_core_never_the_launcher() {
        let folder = std::env::temp_dir().join(format!("core-rollback-test-{}", std::process::id()));
        std::fs::create_dir_all(&folder).unwrap();
        let script = folder.join("watch.ps1");
        std::fs::write(&script, super::WATCHER).unwrap();
        let path = r"C:\Program Files\Aster\Core.exe";
        let run = |list: serde_json::Value, want_id: u32, want_start: u64| -> String {
            let input = folder.join("list.json");
            let output = folder.join("result.txt");
            let _ = std::fs::remove_file(&output);
            std::fs::write(&input, serde_json::json!({ "exe": path, "list": list, "wantId": want_id, "wantStart": want_start }).to_string()).unwrap();
            let status = std::process::Command::new("powershell.exe")
                .args(["-NoProfile", "-NonInteractive", "-ExecutionPolicy", "Bypass", "-File"]).arg(&script)
                .arg("-TestList").arg(&input).arg("-Result").arg(&output)
                .status().unwrap();
            assert!(status.success());
            std::fs::read_to_string(&output).unwrap().trim().to_owned()
        };
        let list = serde_json::json!([
            { "Id": 100, "Path": path, "CommandLine": format!("\"{path}\" --shell"), "Start": 1000 },
            { "Id": 200, "Path": path, "CommandLine": format!("\"{path}\" --gaming-mode --from-shell --shell-ready-handle=1a4"), "Start": 2000 },
            { "Id": 300, "Path": path, "CommandLine": format!("\"{path}\" --recover-desktop-on-exit"), "Start": 3000 },
            { "Id": 400, "Path": path, "CommandLine": format!("\"{path}\" --restore-pointer-on-exit"), "Start": 4000 },
            { "Id": 500, "Path": path, "CommandLine": format!("\"{path}\" --gaming-background 200"), "Start": 5000 },
        ]);
        assert_eq!(run(list.clone(), 200, 2000), "200;True", "the new Core, by id and start time");
        assert_eq!(run(list.clone(), 200, 9_000_000), ";True", "same id, another start time: another process");
        assert_eq!(run(list.clone(), 100, 1000), ";True", "the sign-in launcher, even if its id was written down");
        assert_eq!(run(list.clone(), 300, 3000), ";True", "a helper is never ended");
        let only_helpers = serde_json::json!([
            { "Id": 100, "Path": path, "CommandLine": format!("\"{path}\" --shell"), "Start": 1000 },
            { "Id": 300, "Path": path, "CommandLine": format!("\"{path}\" --recover-desktop-on-exit"), "Start": 3000 },
            { "Id": 500, "Path": path, "CommandLine": format!("\"{path}\" --launch-audio"), "Start": 5000 },
        ]);
        assert_eq!(run(only_helpers, 200, 2000), ";False", "the launcher and helpers don't count as a running Core");
        let _ = std::fs::remove_dir_all(&folder);
    }

    #[test]
    fn the_watcher_never_kills_by_path_alone() {
        assert!(!super::WATCHER.contains("$_.Path -ieq $Exe) } | Stop-Process"), "2.5.0's kill by path is gone");
        assert!(super::WATCHER.contains("Stop-Process -Id $id"));
        // The approval prompt waits for the desktop.
        let wait = super::WATCHER.find("while (-not (Test-Desktop))").unwrap();
        let prompt = super::WATCHER.find("-Verb RunAs").unwrap();
        assert!(wait < prompt);
    }

    #[test]
    fn versions_are_plain() {
        assert!(super::plain_version("1.4.0"));
        assert!(!super::plain_version("1.4.0; rm"));
        assert!(!super::plain_version(""));
    }
}
