//! The volume mixer of Core's Audio widget: each app playing on the current output, with its own level,
//! the same per-app volume Windows' Volume mixer shows. Core's own sounds (its window and the web views
//! it starts, YouTube Music included) are one row, "Core".
//!
//! 2.0.0 (the 1.4.0 tour): each row carries its program's full path, so Core's page can show a game by its name
//! and icon from the library rather than its program file; picture in picture's ducking (pip.rs) reads and sets
//! the level of single processes through `app_sessions` and `set_pid_volume`.

use serde::Serialize;

#[derive(Clone, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct MixerApp {
    /// The processes behind this row (an app can play from several).
    pub pids: Vec<u32>,
    /// The program's file name without ".exe", or "Core" for Core's own sounds.
    pub name: String,
    /// 2.0.0: the program's full path (None for Core, or when Windows doesn't say), to find the game it belongs to.
    pub path: Option<String>,
    pub core: bool,
    /// 0 to 100.
    pub level: u8,
    pub muted: bool,
}

/// An app with a session on the default microphone (Core 1.3.0's Microphone menu). Windows has no per-app
/// microphone level, so this only says who is using it.
#[derive(Clone, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct MicApp {
    pub name: String,
    pub core: bool,
    /// Capturing right now (an open, idle session reads false).
    pub active: bool,
}

#[derive(Clone, Serialize, Default)]
#[serde(rename_all = "camelCase")]
pub struct MicState {
    /// None when there is no microphone.
    pub muted: Option<bool>,
    pub apps: Vec<MicApp>,
}

/// One app session on the default output, for picture in picture's ducking.
#[derive(Clone)]
pub struct AppSession {
    pub pid: u32,
    pub path: Option<std::path::PathBuf>,
    pub core: bool,
    /// 0.0 to 1.0.
    pub level: f32,
}

#[cfg(windows)]
pub use platform::{app_sessions, apps, mic_state, set_level, set_mic_muted, set_pid_volume};
#[cfg(windows)]
pub use platform::set_pid_mute; // Core 2.1.0: Quick Resume (resume.rs)

#[cfg(not(windows))]
pub fn app_sessions() -> Vec<AppSession> { Vec::new() }
#[cfg(not(windows))]
pub fn set_pid_volume(_: u32, _: f32) {}
#[cfg(not(windows))]
pub fn set_pid_mute(_: u32, _: bool) -> bool { false }

#[cfg(not(windows))]
pub fn apps() -> Result<Vec<MixerApp>, String> { Ok(Vec::new()) }
#[cfg(not(windows))]
pub fn set_level(_: &[u32], _: u8) -> Result<(), String> { Err("The mixer isn't available".into()) }
#[cfg(not(windows))]
pub fn mic_state() -> MicState { MicState::default() }
#[cfg(not(windows))]
pub fn set_mic_muted(_: bool) -> Result<(), String> { Err("The microphone isn't available".into()) }

#[cfg(windows)]
mod platform {
    use super::{AppSession, MicApp, MicState, MixerApp};
    use std::ptr::null;
    use sysinfo::{Pid, ProcessRefreshKind, ProcessesToUpdate, System, UpdateKind};
    use windows::core::{Interface, HRESULT};
    use windows::Win32::Media::Audio::{eCapture, eConsole, eRender, AudioSessionStateActive, AudioSessionStateExpired, EDataFlow,
        IAudioSessionControl2, IAudioSessionManager2, IMMDevice, IMMDeviceEnumerator, ISimpleAudioVolume, MMDeviceEnumerator,
        DEVICE_STATE_ACTIVE};
    use windows::Win32::Media::Audio::Endpoints::IAudioEndpointVolume;
    use windows::Win32::System::Com::{CoCreateInstance, CoInitializeEx, CoUninitialize, CLSCTX_ALL, COINIT_MULTITHREADED};

    const UNAVAILABLE: &str = "The mixer isn't available";

    struct Com(bool);
    impl Com {
        fn join() -> Self { Self(unsafe { CoInitializeEx(None, COINIT_MULTITHREADED) }.is_ok()) }
    }
    impl Drop for Com {
        fn drop(&mut self) { if self.0 { unsafe { CoUninitialize() }; } }
    }

    struct Entry { pid: u32, volume: ISimpleAudioVolume, active: bool }

    /// Every app session on the default output that hasn't ended, except Windows' system sounds.
    fn sessions() -> Result<Vec<Entry>, String> { sessions_on(eRender) }

    /// The same on the default output (eRender) or microphone (eCapture).
    fn sessions_on(flow: EDataFlow) -> Result<Vec<Entry>, String> {
        unsafe {
            let list: IMMDeviceEnumerator = CoCreateInstance(&MMDeviceEnumerator, None, CLSCTX_ALL).map_err(|_| UNAVAILABLE)?;
            let device = list.GetDefaultAudioEndpoint(flow, eConsole).map_err(|_| UNAVAILABLE)?;
            sessions_of(&device)
        }
    }

    /// Core 3.4.0: app sessions on every active output, so a level set on the TV is put back even after the
    /// default output changed (sleep, the TV's audio device gone and back).
    fn render_sessions_everywhere() -> Vec<Entry> {
        unsafe {
            let created: windows::core::Result<IMMDeviceEnumerator> = CoCreateInstance(&MMDeviceEnumerator, None, CLSCTX_ALL);
            let Ok(list) = created else { return Vec::new() };
            let Ok(devices) = list.EnumAudioEndpoints(eRender, DEVICE_STATE_ACTIVE) else { return sessions().unwrap_or_default() };
            let mut entries = Vec::new();
            for index in 0..devices.GetCount().unwrap_or(0) {
                let Ok(device) = devices.Item(index) else { continue };
                entries.extend(sessions_of(&device).unwrap_or_default());
            }
            entries
        }
    }

    fn sessions_of(device: &IMMDevice) -> Result<Vec<Entry>, String> {
        unsafe {
            let manager: IAudioSessionManager2 = device.Activate(CLSCTX_ALL, None).map_err(|_| UNAVAILABLE)?;
            let sessions = manager.GetSessionEnumerator().map_err(|_| UNAVAILABLE)?;
            let mut entries = Vec::new();
            for index in 0..sessions.GetCount().unwrap_or(0) {
                let Ok(item) = sessions.GetSession(index) else { continue };
                let state = item.GetState().ok();
                if state == Some(AudioSessionStateExpired) { continue; }
                let Ok(control) = item.cast::<IAudioSessionControl2>() else { continue };
                // S_OK: Windows' system sounds. S_FALSE: an app's session.
                if control.IsSystemSoundsSession() != HRESULT(1) { continue; }
                let mut pid = 0;
                // S_OK means exactly one owning process (AUDCLNT_S_NO_SINGLE_PROCESS is also a success code).
                let status = (control.vtable().GetProcessId)(control.as_raw(), &mut pid);
                if status != HRESULT(0) || pid == 0 { continue; }
                let Ok(volume) = item.cast::<ISimpleAudioVolume>() else { continue };
                entries.push(Entry { pid, volume, active: state == Some(AudioSessionStateActive) });
            }
            Ok(entries)
        }
    }

    /// Whether a process is Core itself or one of the web views it started.
    fn owned_by_core(processes: &System, pid: u32) -> bool {
        let own = Pid::from_u32(std::process::id());
        let mut node = Pid::from_u32(pid);
        for _ in 0..12 {
            if node == own { return true; }
            let Some(process) = processes.process(node) else { return false };
            if !process.name().eq_ignore_ascii_case("msedgewebview2.exe") { return false; }
            let Some(parent) = process.parent() else { return false };
            node = parent;
        }
        false
    }

    fn program_name(processes: &System, pid: u32) -> String {
        processes.process(Pid::from_u32(pid))
            .map(|process| process.name().to_string_lossy().into_owned())
            .map(|name| if name.to_ascii_lowercase().ends_with(".exe") { name[..name.len() - 4].to_owned() } else { name })
            .filter(|name| !name.trim().is_empty())
            .unwrap_or_else(|| "App".into())
    }

    fn program_path(processes: &System, pid: u32) -> Option<std::path::PathBuf> {
        processes.process(Pid::from_u32(pid)).and_then(|process| process.exe()).map(|path| path.to_path_buf())
    }

    pub fn apps() -> Result<Vec<MixerApp>, String> {
        let _com = Com::join();
        let entries = sessions()?;
        let mut processes = System::new();
        processes.refresh_processes_specifics(ProcessesToUpdate::All, true, ProcessRefreshKind::nothing().with_exe(UpdateKind::OnlyIfNotSet));
        let mut rows: Vec<MixerApp> = Vec::new();
        // Core 1.3.0: only the apps making sound right now (Sound menu).
        for entry in entries.into_iter().filter(|entry| entry.active) {
            let core = owned_by_core(&processes, entry.pid);
            let name = if core { "Core".to_owned() } else { program_name(&processes, entry.pid) };
            let (level, muted) = unsafe {
                (entry.volume.GetMasterVolume().map(|v| (v.clamp(0.0, 1.0) * 100.0).round() as u8).unwrap_or(100),
                 entry.volume.GetMute().map(|m| m.as_bool()).unwrap_or(false))
            };
            // One row per program (and one for Core): the first session read gives its level.
            match rows.iter_mut().find(|row| row.core == core && (core || row.name.eq_ignore_ascii_case(&name))) {
                Some(row) => { if !row.pids.contains(&entry.pid) { row.pids.push(entry.pid); } }
                None => {
                    let path = if core { None } else { program_path(&processes, entry.pid).map(|path| path.to_string_lossy().into_owned()) };
                    rows.push(MixerApp { pids: vec![entry.pid], name, path, core, level, muted });
                }
            }
        }
        // Core first, the rest by name.
        rows.sort_by(|a, b| b.core.cmp(&a.core).then_with(|| a.name.to_lowercase().cmp(&b.name.to_lowercase())));
        rows.truncate(12);
        Ok(rows)
    }

    pub fn set_level(pids: &[u32], level: u8) -> Result<(), String> {
        let _com = Com::join();
        let value = f32::from(level.min(100)) / 100.0;
        let mut changed = 0;
        for entry in sessions()? {
            if !pids.contains(&entry.pid) { continue; }
            unsafe {
                if entry.volume.SetMasterVolume(value, null()).is_ok() { changed += 1; }
                if level > 0 { let _ = entry.volume.SetMute(false, null()); }
            }
        }
        if changed == 0 { return Err("That app isn't playing any more".into()); }
        Ok(())
    }

    /// Every app session on the default output that hasn't ended, playing or not, with its level.
    pub fn app_sessions() -> Vec<AppSession> {
        let _com = Com::join();
        let Ok(entries) = sessions() else { return Vec::new() };
        let mut processes = System::new();
        processes.refresh_processes_specifics(ProcessesToUpdate::All, true, ProcessRefreshKind::nothing().with_exe(UpdateKind::OnlyIfNotSet));
        entries.into_iter().map(|entry| AppSession {
            pid: entry.pid,
            path: program_path(&processes, entry.pid),
            core: owned_by_core(&processes, entry.pid),
            level: unsafe { entry.volume.GetMasterVolume() }.unwrap_or(1.0).clamp(0.0, 1.0),
        }).collect()
    }

    /// Sets every session of one process to `level` (0.0 to 1.0), without touching its mute.
    pub fn set_pid_volume(pid: u32, level: f32) {
        let _com = Com::join();
        for entry in render_sessions_everywhere().into_iter().filter(|entry| entry.pid == pid) {
            unsafe { let _ = entry.volume.SetMasterVolume(level.clamp(0.0, 1.0), null()); }
        }
    }

    /// Core 2.1.0 (Quick Resume): mutes (or unmutes) the sessions of one process on the default output that aren't
    /// already so. True when it changed any.
    pub fn set_pid_mute(pid: u32, muted: bool) -> bool {
        let _com = Com::join();
        let mut changed = false;
        for entry in render_sessions_everywhere().into_iter().filter(|entry| entry.pid == pid) {
            unsafe {
                if entry.volume.GetMute().map(|m| m.as_bool()).unwrap_or(!muted) == muted { continue; }
                changed |= entry.volume.SetMute(muted, null()).is_ok();
            }
        }
        changed
    }

    /// Whether the default microphone is muted, and which apps have it open.
    pub fn mic_state() -> MicState {
        let _com = Com::join();
        let read = || -> Option<bool> {
            unsafe {
                let list: IMMDeviceEnumerator = CoCreateInstance(&MMDeviceEnumerator, None, CLSCTX_ALL).ok()?;
                let device = list.GetDefaultAudioEndpoint(eCapture, eConsole).ok()?;
                let volume: IAudioEndpointVolume = device.Activate(CLSCTX_ALL, None).ok()?;
                Some(volume.GetMute().ok()?.as_bool())
            }
        };
        let muted = read();
        let Some(muted) = muted else { return MicState::default() };
        let mut processes = System::new();
        processes.refresh_processes_specifics(ProcessesToUpdate::All, true, ProcessRefreshKind::nothing());
        let mut apps: Vec<MicApp> = Vec::new();
        for entry in sessions_on(eCapture).unwrap_or_default() {
            let core = owned_by_core(&processes, entry.pid);
            let name = if core { "Core".to_owned() } else { program_name(&processes, entry.pid) };
            match apps.iter_mut().find(|app| app.core == core && (core || app.name.eq_ignore_ascii_case(&name))) {
                Some(app) => app.active |= entry.active,
                None => apps.push(MicApp { name, core, active: entry.active }),
            }
        }
        apps.sort_by(|a, b| b.active.cmp(&a.active).then_with(|| a.name.to_lowercase().cmp(&b.name.to_lowercase())));
        apps.truncate(8);
        MicState { muted: Some(muted), apps }
    }

    pub fn set_mic_muted(muted: bool) -> Result<(), String> {
        const FAILED: &str = "Could not change the microphone";
        let _com = Com::join();
        unsafe {
            let list: IMMDeviceEnumerator = CoCreateInstance(&MMDeviceEnumerator, None, CLSCTX_ALL).map_err(|_| FAILED)?;
            let device = list.GetDefaultAudioEndpoint(eCapture, eConsole).map_err(|_| FAILED)?;
            let volume: IAudioEndpointVolume = device.Activate(CLSCTX_ALL, None).map_err(|_| FAILED)?;
            volume.SetMute(muted, null()).map_err(|_| FAILED.into())
        }
    }
}
