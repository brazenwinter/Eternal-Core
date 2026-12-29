//! What Windows says about the screen under a game: its mode, the one saved for the desktop and, for the log, who has
//! the screen and what really goes to the TV. Nothing here changes any of it.
use windows_sys::Win32::{
    Foundation::{HWND, LPARAM, RECT},
    Graphics::Gdi::{EnumDisplaySettingsW, GetMonitorInfoW, MonitorFromWindow, DEVMODEW, ENUM_CURRENT_SETTINGS, ENUM_REGISTRY_SETTINGS,
        MONITORINFOEXW, MONITOR_DEFAULTTONEAREST},
    UI::WindowsAndMessaging::{EnumWindows, GetClassNameW, GetWindowThreadProcessId},
};

#[derive(Clone, Copy, Debug, PartialEq)]
pub(crate) struct Mode { pub(crate) width: u32, pub(crate) height: u32, pub(crate) hz: u32 }

impl std::fmt::Display for Mode {
    fn fmt(&self, f: &mut std::fmt::Formatter<'_>) -> std::fmt::Result { write!(f, "{}x{}@{}", self.width, self.height, self.hz) }
}

fn screen(window: HWND) -> Option<([u16; 32], RECT)> {
    unsafe {
        let mut info: MONITORINFOEXW = std::mem::zeroed();
        info.monitorInfo.cbSize = std::mem::size_of::<MONITORINFOEXW>() as u32;
        (GetMonitorInfoW(MonitorFromWindow(window, MONITOR_DEFAULTTONEAREST), &mut info.monitorInfo) != 0)
            .then_some((info.szDevice, info.monitorInfo.rcMonitor))
    }
}

fn read(device: &[u16; 32], which: u32) -> Option<Mode> {
    unsafe {
        let mut mode: DEVMODEW = std::mem::zeroed();
        mode.dmSize = std::mem::size_of::<DEVMODEW>() as u16;
        // 0 and 1 stand for «whatever the screen does».
        (EnumDisplaySettingsW(device.as_ptr(), which, &mut mode) != 0 && mode.dmDisplayFrequency > 1 && mode.dmPelsWidth > 0 && mode.dmPelsHeight > 0)
            .then_some(Mode { width: mode.dmPelsWidth, height: mode.dmPelsHeight, hz: mode.dmDisplayFrequency })
    }
}

/// The mode the window's screen is in, and the one saved for its desktop.
pub(crate) fn modes(window: HWND) -> Option<(Mode, Mode)> {
    let (device, _) = screen(window)?;
    Some((read(&device, ENUM_CURRENT_SETTINGS)?, read(&device, ENUM_REGISTRY_SETTINGS)?))
}

/// The window Windows itself puts under a game whose full screen it composes with the others.
fn proxy(pid: u32) -> bool {
    unsafe extern "system" fn visit(window: HWND, found: LPARAM) -> i32 {
        let (pid, found) = &mut *(found as *mut (u32, bool));
        let (mut owner, mut class) = (0, [0u16; 24]);
        GetWindowThreadProcessId(window, &mut owner);
        if owner != *pid { return 1; }
        let length = GetClassNameW(window, class.as_mut_ptr(), class.len() as i32).max(0) as usize;
        if !class[..length].iter().copied().eq("D3DProxyWindow".encode_utf16()) { return 1; }
        *found = true;
        0
    }
    let mut search = (pid, false);
    unsafe { EnumWindows(Some(visit), &mut search as *mut _ as LPARAM) };
    search.1
}

/// The Direct3D that draws this program's full screen, when it is one Windows 11 always shows other windows over.
fn composed(pid: u32) -> Option<&'static str> {
    match crate::in_game::api(pid) { Some(12) => Some("Direct3D 12"), Some(8) => Some("Direct3D 8"), Some(_) => None, None => older(&crate::in_game::modules(pid)?) }
}

/// By the libraries alone, for a game Aster is not in: only one that has nothing newer.
fn older(modules: &[(String, String)]) -> Option<&'static str> {
    const NEWER: [&str; 6] = ["d3d9.dll", "d3d10.dll", "d3d10_1.dll", "d3d10core.dll", "d3d11.dll", "d3d12.dll"];
    let own = modules.iter().any(|(name, path)| name == "d3d8.dll" && crate::in_game::of_windows(name, path));
    (own && !modules.iter().any(|(name, _)| NEWER.contains(&name.as_str()))).then_some("Direct3D 8")
}

/// Windows says «full screen Direct3D» of every game that asked for the whole screen, and shows a notice over some of
/// them all the same: Direct3D 8 and 12 at every try, 10 and 11 never, 9 and DirectDraw not always (measured on Windows
/// 11, 28 Dec, in the picture on its way to the TV). What is not certain counts as hidden. Asked again after two seconds.
pub(crate) fn hides_others(window: HWND) -> bool {
    static LAST: std::sync::Mutex<Option<(u32, std::time::Instant, Option<&'static str>)>> = std::sync::Mutex::new(None);
    let mut pid = 0;
    unsafe { GetWindowThreadProcessId(window, &mut pid) };
    if pid == 0 || pid == std::process::id() || !crate::frame_meter::windows_11() { return true; }
    let before = *LAST.lock().unwrap_or_else(|error| error.into_inner());
    if let Some((_, _, answer)) = before.filter(|(old, at, _)| *old == pid && at.elapsed() < std::time::Duration::from_secs(2)) { return answer.is_none(); }
    let answer = composed(pid);
    *LAST.lock().unwrap_or_else(|error| error.into_inner()) = Some((pid, std::time::Instant::now(), answer));
    if before.is_none_or(|(old, _, last)| old != pid || last != answer) {
        crate::log::info(&format!("screen: pid={pid} full screen, other windows {}", answer.map_or_else(|| "hidden".to_owned(), |api| format!("are seen over it: {api}"))));
    }
    answer.is_none()
}

/// What the TV receives, which is not always the mode: the graphics card may do the stretching.
fn signal(device: &[u16; 32]) -> Option<String> {
    use windows_sys::Win32::{Devices::Display::{DisplayConfigGetDeviceInfo, GetDisplayConfigBufferSizes, QueryDisplayConfig, DISPLAYCONFIG_DEVICE_INFO_GET_SOURCE_NAME,
        DISPLAYCONFIG_DEVICE_INFO_HEADER, DISPLAYCONFIG_MODE_INFO, DISPLAYCONFIG_MODE_INFO_TYPE_TARGET, DISPLAYCONFIG_PATH_INFO,
        DISPLAYCONFIG_SOURCE_DEVICE_NAME, QDC_ONLY_ACTIVE_PATHS}, Foundation::ERROR_SUCCESS};
    let (mut paths, mut modes) = (0, 0);
    unsafe {
        if GetDisplayConfigBufferSizes(QDC_ONLY_ACTIVE_PATHS, &mut paths, &mut modes) != ERROR_SUCCESS || paths > 128 || modes > 512 { return None; }
        let mut path_data = vec![DISPLAYCONFIG_PATH_INFO::default(); paths as usize];
        let mut mode_data = vec![DISPLAYCONFIG_MODE_INFO::default(); modes as usize];
        if QueryDisplayConfig(QDC_ONLY_ACTIVE_PATHS, &mut paths, path_data.as_mut_ptr(), &mut modes, mode_data.as_mut_ptr(), std::ptr::null_mut()) != ERROR_SUCCESS { return None; }
        path_data.truncate(paths as usize);
        mode_data.truncate(modes as usize);
        path_data.iter().find_map(|path| {
            let mut name = DISPLAYCONFIG_SOURCE_DEVICE_NAME {
                header: DISPLAYCONFIG_DEVICE_INFO_HEADER { r#type: DISPLAYCONFIG_DEVICE_INFO_GET_SOURCE_NAME, size: std::mem::size_of::<DISPLAYCONFIG_SOURCE_DEVICE_NAME>() as u32,
                    adapterId: path.sourceInfo.adapterId, id: path.sourceInfo.id }, ..Default::default() };
            if DisplayConfigGetDeviceInfo(&mut name.header) != 0 || name.viewGdiDeviceName != *device { return None; }
            let mode = mode_data.get(path.targetInfo.Anonymous.modeInfoIdx as usize).filter(|mode| mode.infoType == DISPLAYCONFIG_MODE_INFO_TYPE_TARGET)?;
            let sent = mode.Anonymous.targetMode.targetVideoSignalInfo;
            let hz = f64::from(sent.vSyncFreq.Numerator) / f64::from(sent.vSyncFreq.Denominator.max(1));
            Some(format!("{}x{}@{hz:.0} scaling={}", sent.activeSize.cx, sent.activeSize.cy, path.targetInfo.scaling))
        })
    }
}

/// One line of the log, written away from whoever asks.
pub(crate) fn note(why: &'static str, window: HWND) {
    let window = window as isize;
    let _ = std::thread::Builder::new().name("Aster screen note".into()).spawn(move || {
        let window = window as HWND;
        let (mut pid, mut state) = (0, 0);
        unsafe { GetWindowThreadProcessId(window, &mut pid) };
        if pid == 0 || pid == std::process::id() { return; }
        let known = unsafe { windows_sys::Win32::UI::Shell::SHQueryUserNotificationState(&mut state) } >= 0;
        let Some((device, _)) = screen(window) else { return };
        let say = |mode: Option<Mode>| mode.map_or_else(|| "unknown".to_owned(), |mode| mode.to_string());
        crate::log::info(&format!("screen: why={why} pid={pid} state={} proxy={} mode={} desktop={} signal={}", if known { state } else { -1 }, proxy(pid),
            say(read(&device, ENUM_CURRENT_SETTINGS)), say(read(&device, ENUM_REGISTRY_SETTINGS)), signal(&device).unwrap_or_else(|| "unknown".into())));
    });
}

#[test]
fn only_an_old_game_without_anything_newer_is_known_by_its_libraries() {
    let own = |name: &str| (name.to_owned(), format!("c:\\windows\\syswow64\\{name}"));
    assert_eq!((older(&[own("d3d8.dll"), own("dxgi.dll")]), older(&[own("ddraw.dll")]), older(&[own("d3d8.dll"), own("d3d9.dll")])), (Some("Direct3D 8"), None, None));
    // dgVoodoo, d3d8to9: what they draw with is theirs.
    assert_eq!(older(&[("d3d8.dll".into(), "d:\\games\\one\\d3d8.dll".into())]), None);
}
