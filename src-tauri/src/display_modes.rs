use serde::{Deserialize, Serialize};

#[derive(Clone, Copy, Debug, Deserialize, Serialize, PartialEq, Eq, PartialOrd, Ord)]
pub struct DisplayMode { width: u32, height: u32, hz: u32 }

#[derive(Serialize)]
struct DisplayTarget { id: String, name: String, hdr: Option<bool> }

#[derive(Serialize)]
#[serde(rename_all = "camelCase")]
pub struct DisplayModes {
    current: DisplayMode,
    modes: Vec<DisplayMode>,
    preview: bool,
    displays: Vec<DisplayTarget>,
    selected_display: String,
}

const UNAVAILABLE: &str = "Display modes are unavailable";
const UNSUPPORTED: &str = "Windows rejected this display mode";
const DISPLAY_CHANGED: &str = "The selected display changed. Open display settings again.";
const ACTIVE_PREVIEW: &str = "Confirm or cancel the current display preview first";
const HDR_UNAVAILABLE: &str = "HDR is unavailable on the selected display";
const HDR_FAILED: &str = "Windows could not apply the HDR setting";
const STREAMING: &str = "Display changes are paused while this PC is streaming";

#[cfg(windows)]
mod native {
    use super::*;
    use std::{mem::size_of, ptr::{null, null_mut}, sync::Mutex, time::{Duration, Instant}};
    use windows_sys::Win32::{
        Devices::Display::{
            DisplayConfigGetDeviceInfo, DisplayConfigSetDeviceInfo, GetDisplayConfigBufferSizes, QueryDisplayConfig,
            DISPLAYCONFIG_DEVICE_INFO_HEADER, DISPLAYCONFIG_DEVICE_INFO_GET_ADVANCED_COLOR_INFO,
            DISPLAYCONFIG_DEVICE_INFO_GET_SOURCE_NAME, DISPLAYCONFIG_DEVICE_INFO_GET_TARGET_NAME,
            DISPLAYCONFIG_DEVICE_INFO_SET_ADVANCED_COLOR_STATE, DISPLAYCONFIG_GET_ADVANCED_COLOR_INFO,
            DISPLAYCONFIG_PATH_INFO, DISPLAYCONFIG_PATH_TARGET_INFO, DISPLAYCONFIG_MODE_INFO,
            DISPLAYCONFIG_SOURCE_DEVICE_NAME, DISPLAYCONFIG_TARGET_DEVICE_NAME, QDC_ONLY_ACTIVE_PATHS,
        },
        Foundation::{ERROR_INSUFFICIENT_BUFFER, ERROR_SUCCESS, LUID},
        Graphics::Gdi::{
            ChangeDisplaySettingsExW, EnumDisplayDevicesW, EnumDisplaySettingsW, DEVMODEW, DISPLAY_DEVICEW,
            CDS_FULLSCREEN, CDS_NORESET, CDS_SET_PRIMARY, CDS_TEST, CDS_UPDATEREGISTRY, DISP_CHANGE_SUCCESSFUL, DM_POSITION,
            DISPLAY_DEVICE_ATTACHED_TO_DESKTOP, DISPLAY_DEVICE_MIRRORING_DRIVER, DISPLAY_DEVICE_PRIMARY_DEVICE,
            DM_BITSPERPEL, DM_DISPLAYFLAGS, DM_DISPLAYFREQUENCY, DM_PELSHEIGHT, DM_PELSWIDTH, ENUM_CURRENT_SETTINGS,
        },
    };

    const PREVIEW_TIME: Duration = Duration::from_secs(10);
    const GET_ADVANCED_COLOR_INFO_2: i32 = 15;
    const SET_HDR_STATE: i32 = 16;

    #[repr(C)]
    #[derive(Default)]
    struct AdvancedColorInfo2 {
        header: DISPLAYCONFIG_DEVICE_INFO_HEADER,
        flags: u32,
        color_encoding: u32,
        bits_per_channel: u32,
        active_mode: u32,
    }

    #[repr(C)]
    struct SetColorState {
        header: DISPLAYCONFIG_DEVICE_INFO_HEADER,
        flags: u32,
    }

    struct Screen {
        id: String,
        name: String,
        gdi_name: [u16; 32],
        primary: bool,
        hdr_target: Option<DISPLAYCONFIG_PATH_TARGET_INFO>,
    }

    enum DisplayChange {
        Mode { original: DEVMODEW, applied: DEVMODEW },
        Hdr { original: bool, applied: bool },
    }

    struct Preview {
        display: String,
        change: DisplayChange,
        expires_at: Instant,
    }

    static PREVIEW: Mutex<Option<Preview>> = Mutex::new(None);

    fn contents(text: &[u16]) -> String {
        let end = text.iter().position(|unit| *unit == 0).unwrap_or(text.len());
        String::from_utf16_lossy(&text[..end])
    }

    fn device_info_header<T>(kind: i32, adapter: LUID, id: u32) -> DISPLAYCONFIG_DEVICE_INFO_HEADER {
        DISPLAYCONFIG_DEVICE_INFO_HEADER { r#type: kind, size: size_of::<T>() as u32, adapterId: adapter, id }
    }

    fn active_paths() -> Vec<DISPLAYCONFIG_PATH_INFO> {
        for _ in 0..3 {
            let (mut paths, mut modes) = (0, 0);
            let result = unsafe { GetDisplayConfigBufferSizes(QDC_ONLY_ACTIVE_PATHS, &mut paths, &mut modes) };
            if result != ERROR_SUCCESS || paths == 0 || paths > 128 || modes > 512 { return Vec::new(); }
            let mut path_data = vec![DISPLAYCONFIG_PATH_INFO::default(); paths as usize];
            let mut mode_data = vec![DISPLAYCONFIG_MODE_INFO::default(); modes as usize];
            let result = unsafe {
                QueryDisplayConfig(QDC_ONLY_ACTIVE_PATHS, &mut paths, path_data.as_mut_ptr(), &mut modes, mode_data.as_mut_ptr(), null_mut())
            };
            if result == ERROR_INSUFFICIENT_BUFFER { continue; }
            if result != ERROR_SUCCESS { return Vec::new(); }
            path_data.truncate(paths as usize);
            return path_data;
        }
        Vec::new()
    }

    fn read_device(parent: *const u16, index: u32) -> Option<DISPLAY_DEVICEW> {
        let mut device = DISPLAY_DEVICEW { cb: size_of::<DISPLAY_DEVICEW>() as u32, ..DISPLAY_DEVICEW::default() };
        (unsafe { EnumDisplayDevicesW(parent, index, &mut device, 0) } != 0).then_some(device)
    }

    fn screens() -> Vec<Screen> {
        let target_names = active_paths().into_iter().filter_map(|info| {
            let source = info.sourceInfo;
            let target = info.targetInfo;
            let mut source_name = DISPLAYCONFIG_SOURCE_DEVICE_NAME {
                header: device_info_header::<DISPLAYCONFIG_SOURCE_DEVICE_NAME>(DISPLAYCONFIG_DEVICE_INFO_GET_SOURCE_NAME, source.adapterId, source.id),
                ..Default::default()
            };
            let mut target_name = DISPLAYCONFIG_TARGET_DEVICE_NAME {
                header: device_info_header::<DISPLAYCONFIG_TARGET_DEVICE_NAME>(DISPLAYCONFIG_DEVICE_INFO_GET_TARGET_NAME, target.adapterId, target.id),
                ..Default::default()
            };
            if unsafe { DisplayConfigGetDeviceInfo(&mut source_name.header) } != 0
                || unsafe { DisplayConfigGetDeviceInfo(&mut target_name.header) } != 0 {
                return None;
            }
            Some((contents(&source_name.viewGdiDeviceName), target, contents(&target_name.monitorDevicePath), contents(&target_name.monitorFriendlyDeviceName)))
        }).collect::<Vec<_>>();

        let mut result = (0..64).map_while(|index| read_device(null(), index)).filter_map(|device| {
            if device.StateFlags & DISPLAY_DEVICE_ATTACHED_TO_DESKTOP == 0 || device.StateFlags & DISPLAY_DEVICE_MIRRORING_DRIVER != 0 {
                return None;
            }
            read(&device.DeviceName, ENUM_CURRENT_SETTINGS)?;
            let screen_name = contents(&device.DeviceName);
            let mut paths = target_names.iter().filter(|(name, _, _, _)| *name == screen_name).collect::<Vec<_>>();
            paths.sort_by(|first, second| first.2.cmp(&second.2));
            let monitors = (0..16).map_while(|index| read_device(device.DeviceName.as_ptr(), index)).collect::<Vec<_>>();
            let identity = if paths.is_empty() {
                monitors.iter().map(|monitor| contents(&monitor.DeviceID)).collect::<Vec<_>>().join("|")
            } else {
                paths.iter().map(|(_, _, path, _)| path.as_str()).collect::<Vec<_>>().join("|")
            };
            let name = paths.iter().map(|(_, _, _, name)| name.as_str()).filter(|name| !name.is_empty()).collect::<Vec<_>>().join(" / ");
            let name = if name.is_empty() {
                monitors.first().map(|monitor| contents(&monitor.DeviceString)).filter(|name| !name.is_empty()).unwrap_or_else(|| screen_name.clone())
            } else { name };
            Some(Screen {
                id: format!("{screen_name}|{identity}"),
                name,
                gdi_name: device.DeviceName,
                primary: device.StateFlags & DISPLAY_DEVICE_PRIMARY_DEVICE != 0,
                // Mirrored displays share a mode but each has an independent HDR target.
                hdr_target: match paths.as_slice() { [target] if !target.2.is_empty() => Some(target.1), _ => None },
            })
        }).collect::<Vec<_>>();
        result.sort_by_key(|screen| !screen.primary);
        result
    }

    fn active_screen<'a>(list: &'a [Screen], id: Option<&str>) -> Result<&'a Screen, &'static str> {
        match id {
            // Core 3.4.0 (code check N0711): Windows can renumber its outputs (the \\.\DISPLAYn part of the id) while a game
            // runs, so the same physical screen is found by its monitor too, as elsewhere in this file.
            Some(id) => list.iter().find(|screen| screen.id == id)
                .or_else(|| list.iter().find(|screen| same_screen(&screen.id, id))).ok_or(DISPLAY_CHANGED),
            None => list.first().ok_or(UNAVAILABLE),
        }
    }

    fn hdr_state(target: &DISPLAYCONFIG_PATH_TARGET_INFO) -> Option<(bool, i32)> {
        let mut modern = AdvancedColorInfo2 {
            header: device_info_header::<AdvancedColorInfo2>(GET_ADVANCED_COLOR_INFO_2, target.adapterId, target.id),
            ..Default::default()
        };
        if unsafe { DisplayConfigGetDeviceInfo(&mut modern.header) } == 0 {
            // The newer capability differentiates HDR from wide colour gamut.
            return (modern.flags & 0x18 == 0x10).then_some((modern.flags & 0x20 != 0, SET_HDR_STATE));
        }
        let mut legacy = DISPLAYCONFIG_GET_ADVANCED_COLOR_INFO {
            header: device_info_header::<DISPLAYCONFIG_GET_ADVANCED_COLOR_INFO>(DISPLAYCONFIG_DEVICE_INFO_GET_ADVANCED_COLOR_INFO, target.adapterId, target.id),
            ..Default::default()
        };
        if unsafe { DisplayConfigGetDeviceInfo(&mut legacy.header) } != 0 { return None; }
        let bits = unsafe { legacy.Anonymous.Anonymous._bitfield };
        (bits & 0xD == 1).then_some((bits & 0x2 != 0, DISPLAYCONFIG_DEVICE_INFO_SET_ADVANCED_COLOR_STATE))
    }

    fn set_color_state(target: &DISPLAYCONFIG_PATH_TARGET_INFO, kind: i32, enabled: bool) -> bool {
        let packet = SetColorState {
            header: device_info_header::<SetColorState>(kind, target.adapterId, target.id),
            flags: enabled.into(),
        };
        unsafe { DisplayConfigSetDeviceInfo(&packet.header) == 0 }
    }

    /// A television, nearly always: after a sleep its picture comes seconds later than Windows thinks.
    pub fn on_hdmi() -> bool {
        active_paths().iter().any(|path| path.targetInfo.outputTechnology == windows_sys::Win32::Devices::Display::DISPLAYCONFIG_OUTPUT_TECHNOLOGY_HDMI)
    }

    /// Virtual displays that Apollo-style streaming hosts attach for the length of a session.
    pub fn virtual_display_attached() -> bool {
        const DRIVERS: [&str; 4] = ["sudomaker", "sudovda", "virtual display", "iddsampledriver"];
        (0..64).map_while(|index| read_device(null(), index)).any(|device| {
            let driver = contents(&device.DeviceString).to_ascii_lowercase();
            device.StateFlags & DISPLAY_DEVICE_ATTACHED_TO_DESKTOP != 0 && DRIVERS.iter().any(|name| driver.contains(name))
        })
    }

    pub fn set_hdr(display: &str, expected: bool, enabled: bool) -> Result<DisplayModes, &'static str> {
        let mut state = PREVIEW.lock().map_err(|_| UNAVAILABLE)?;
        if state.is_some() { return Err(ACTIVE_PREVIEW); }
        if crate::gaming_mode::streaming_session() { return Err(STREAMING); }
        let list = screens();
        let target = active_screen(&list, Some(display))?.hdr_target.ok_or(HDR_UNAVAILABLE)?;
        let (before, kind) = hdr_state(&target).ok_or(HDR_UNAVAILABLE)?;
        if before != expected { return Err(DISPLAY_CHANGED); }
        if before != enabled {
            if !set_color_state(&target, kind, enabled) { return Err(HDR_FAILED); }
            for _ in 0..8 {
                let list = screens();
                let current = active_screen(&list, Some(display)).ok().and_then(|screen| screen.hdr_target);
                if current.and_then(|target| hdr_state(&target)).is_some_and(|(value, _)| value == enabled) {
                    let trial = Preview { display: display.to_owned(), change: DisplayChange::Hdr { original: before, applied: enabled }, expires_at: Instant::now() + PREVIEW_TIME };
                    let shown = snapshot(Some(display), true);
                    if shown.is_ok() { arm_preview(&mut state, trial); } else { restore(&trial); }
                    return shown;
                }
                std::thread::sleep(Duration::from_millis(50));
            }
            if let Some(target) = active_screen(&screens(), Some(display)).ok().and_then(|screen| screen.hdr_target) {
                let _ = set_color_state(&target, kind, before);
            }
            return Err(HDR_FAILED);
        }
        snapshot(Some(display), false)
    }

    fn mode(data: &DEVMODEW) -> DisplayMode {
        DisplayMode { width: data.dmPelsWidth, height: data.dmPelsHeight, hz: data.dmDisplayFrequency }
    }

    fn read(name: &[u16; 32], index: u32) -> Option<DEVMODEW> {
        let mut data = DEVMODEW { dmSize: size_of::<DEVMODEW>() as u16, ..DEVMODEW::default() };
        (unsafe { EnumDisplaySettingsW(name.as_ptr(), index, &mut data) } != 0).then_some(data)
    }

    fn candidates(name: [u16; 32], current: DEVMODEW) -> impl Iterator<Item = DEVMODEW> {
        (0..4096).map_while(move |index| read(&name, index)).filter(move |data| {
            data.dmBitsPerPel == current.dmBitsPerPel && data.dmPelsWidth >= 640 && data.dmPelsHeight >= 480
                && data.dmDisplayFrequency > 1
                && unsafe { data.Anonymous2.dmDisplayFlags == current.Anonymous2.dmDisplayFlags }
                && unsafe { data.Anonymous1.Anonymous2.dmDisplayOrientation == current.Anonymous1.Anonymous2.dmDisplayOrientation }
        })
    }

    fn apply(screen: &Screen, mut mode: DEVMODEW, flags: u32) -> bool {
        mode.dmFields &= DM_BITSPERPEL | DM_DISPLAYFLAGS | DM_DISPLAYFREQUENCY | DM_PELSHEIGHT | DM_PELSWIDTH;
        mode.dmDriverExtra = 0;
        unsafe { ChangeDisplaySettingsExW(screen.gdi_name.as_ptr(), &mode, null_mut(), flags, null()) == DISP_CHANGE_SUCCESSFUL }
    }

    fn snapshot(display: Option<&str>, active: bool) -> Result<DisplayModes, &'static str> {
        let list = screens();
        let screen = active_screen(&list, display)?;
        let current = read(&screen.gdi_name, ENUM_CURRENT_SETTINGS).ok_or(UNAVAILABLE)?;
        let mut modes: Vec<_> = candidates(screen.gdi_name, current).map(|candidate| mode(&candidate)).collect();
        modes.push(mode(&current));
        modes.sort_unstable();
        modes.dedup();
        Ok(DisplayModes {
            current: mode(&current),
            modes,
            preview: active,
            selected_display: screen.id.clone(),
            displays: list.into_iter().map(|screen| DisplayTarget {
                id: screen.id,
                name: screen.name,
                hdr: screen.hdr_target.and_then(|target| hdr_state(&target)).map(|(state, _)| state),
            }).collect(),
        })
    }

    pub fn settings(display: Option<&str>) -> Result<DisplayModes, &'static str> {
        let state = PREVIEW.lock().map_err(|_| UNAVAILABLE)?;
        let preview = state.as_ref();
        snapshot(preview.map(|trial| trial.display.as_str()).or(display), preview.is_some())
    }

    pub fn preview(request: DisplayMode, display: Option<&str>, expected: Option<DisplayMode>) -> Result<DisplayModes, &'static str> {
        let mut state = PREVIEW.lock().map_err(|_| UNAVAILABLE)?;
        if state.is_some() { return Err(ACTIVE_PREVIEW); }
        if crate::gaming_mode::streaming_session() { return Err(STREAMING); }
        let list = screens();
        let screen = active_screen(&list, display)?;
        let original = read(&screen.gdi_name, ENUM_CURRENT_SETTINGS).ok_or(UNAVAILABLE)?;
        if expected.is_some_and(|expected| expected != mode(&original)) { return Err(DISPLAY_CHANGED); }
        if mode(&original) == request { return snapshot(Some(&screen.id), false); }
        let applied = candidates(screen.gdi_name, original).find(|candidate| mode(candidate) == request).ok_or(UNSUPPORTED)?;
        if !apply(screen, applied, CDS_TEST) || !apply(screen, applied, CDS_FULLSCREEN) { return Err(UNSUPPORTED); }
        let expires_at = Instant::now() + PREVIEW_TIME;
        let trial = Preview { display: screen.id.clone(), change: DisplayChange::Mode { original, applied }, expires_at };
        let shown = snapshot(Some(&screen.id), true);
        if !shown.as_ref().is_ok_and(|shown| shown.current == request) {
            restore(&trial);
            return Err(UNSUPPORTED);
        }
        arm_preview(&mut state, trial);
        shown
    }

    fn arm_preview(state: &mut Option<Preview>, trial: Preview) {
        let expires_at = trial.expires_at;
        *state = Some(trial);
        std::thread::spawn(move || {
            std::thread::sleep(expires_at.saturating_duration_since(Instant::now()));
            if let Ok(mut state) = PREVIEW.lock() {
                if state.as_ref().is_some_and(|trial| trial.expires_at == expires_at) {
                    if let Some(trial) = state.take() { restore(&trial); }
                }
            }
        });
    }

    fn take_preview(state: &mut Option<Preview>, display: Option<&str>) -> Result<Option<Preview>, &'static str> {
        if let (Some(trial), Some(display)) = (state.as_ref(), display) {
            if trial.display != display { return Err(DISPLAY_CHANGED); }
        }
        Ok(state.take())
    }

    pub fn finish(keep: bool, display: Option<&str>) -> Result<DisplayModes, &'static str> {
        let mut state = PREVIEW.lock().map_err(|_| UNAVAILABLE)?;
        let trial = take_preview(&mut state, display)?;
        if let Some(ref trial) = trial {
            if keep && Instant::now() < trial.expires_at {
                let list = screens();
                let screen = active_screen(&list, Some(&trial.display))?;
                let kept = match trial.change {
                    DisplayChange::Mode { applied, .. } => read(&screen.gdi_name, ENUM_CURRENT_SETTINGS)
                        .is_some_and(|current| mode(&current) == mode(&applied)) && apply(screen, applied, CDS_UPDATEREGISTRY),
                    DisplayChange::Hdr { applied, .. } => screen.hdr_target.as_ref().and_then(hdr_state).is_some_and(|(enabled, _)| enabled == applied),
                };
                if !kept {
                    restore(trial);
                    return Err(UNSUPPORTED);
                }
            } else { restore(trial); }
        }
        snapshot(trial.as_ref().map(|trial| trial.display.as_str()).or(display), false)
    }

    fn restore(trial: &Preview) {
        let list = screens();
        let Ok(screen) = active_screen(&list, Some(&trial.display)) else { return; };
        match trial.change {
            DisplayChange::Mode { original, .. } => {
                if !apply(screen, original, 0) {
                    unsafe { ChangeDisplaySettingsExW(screen.gdi_name.as_ptr(), null(), null_mut(), 0, null()); }
                }
            }
            DisplayChange::Hdr { original, .. } => {
                if let Some(target) = screen.hdr_target.as_ref() {
                    if let Some((enabled, kind)) = hdr_state(target) {
                        if enabled != original { set_color_state(target, kind, original); }
                    }
                }
            }
        }
    }

    pub(crate) fn destination(app: &tauri::AppHandle) -> Option<String> {
        use tauri::Manager;
        if let Some(tried) = crate::eternal::screen_choice::tried() { return Some(tried); } // Core: a screen being tried for 15 s
        let state = app.try_state::<crate::store::AppState>()?;
        let user = state.user.lock().ok()?;
        user.settings.aster.as_ref()?.get("outputDisplay")?.as_str().filter(|s| !s.is_empty()).map(str::to_owned)
    }

    fn output_screen<'a>(list: &'a [Screen], output: Option<&str>) -> Option<&'a Screen> {
        list.iter().find(|screen| Some(screen.id.as_str()) == output)
            .or_else(|| list.iter().find(|screen| output.is_some_and(|output| same_screen(&screen.id, output)))) // Core: renumbered by Windows
            .or_else(|| list.iter().find(|screen| screen.primary))
    }

    /// Core (eternal/screen_choice.rs): every screen that is on, where it sits and what it shows.
    pub(crate) fn core_screens() -> Vec<crate::eternal::screen_choice::Screen> {
        screens().into_iter().filter_map(|screen| {
            let mode = read(&screen.gdi_name, ENUM_CURRENT_SETTINGS)?;
            let point = unsafe { mode.Anonymous1.Anonymous2.dmPosition };
            Some(crate::eternal::screen_choice::Screen { device: contents(&screen.gdi_name), id: screen.id, name: screen.name, primary: screen.primary,
                x: point.x, y: point.y, width: mode.dmPelsWidth, height: mode.dmPelsHeight, hz: mode.dmDisplayFrequency,
                hdr: screen.hdr_target.and_then(|target| hdr_state(&target)).map(|(on, _)| on) })
        }).collect()
    }

    pub(super) fn output_size(output: &str) -> Option<(u32, u32)> {
        let list = screens();
        let screen = output_screen(&list, Some(output))?;
        let mode = read(&screen.gdi_name, ENUM_CURRENT_SETTINGS)?;
        Some((mode.dmPelsWidth, mode.dmPelsHeight))
    }

    /// Use virtual desktop coordinates. Changing the primary monitor or display mode
    /// would also move every unrelated application on the desktop.
    pub(crate) fn position_window(window: windows_sys::Win32::Foundation::HWND, output: &str, full: bool) -> bool {
        use windows_sys::Win32::{Foundation::RECT, UI::WindowsAndMessaging::*};
        if window.is_null() || crate::gaming_mode::streaming_session() { return false; }
        let list = screens();
        let Some(screen) = output_screen(&list, Some(output)) else { return false };
        let Some(mode) = read(&screen.gdi_name, ENUM_CURRENT_SETTINGS) else { return false };
        let point = unsafe { mode.Anonymous1.Anonymous2.dmPosition };
        let (width, height) = (mode.dmPelsWidth as i32, mode.dmPelsHeight as i32);
        if width <= 0 || height <= 0 { return false; }
        let mut current = RECT::default();
        if unsafe { GetWindowRect(window, &mut current) } == 0 { return false; }
        let (w, h) = (current.right - current.left, current.bottom - current.top);
        let mut flags = SWP_NOZORDER | SWP_NOACTIVATE | SWP_NOOWNERZORDER | SWP_ASYNCWINDOWPOS;
        let (x, y) = if full {
            if (point.x, point.y, width, height) == (current.left, current.top, w, h) { return false; }
            (point.x, point.y)
        } else {
            if (point.x..point.x + width).contains(&(current.left + w / 2))
                && (point.y..point.y + height).contains(&(current.top + h / 2)) { return false; }
            flags |= SWP_NOSIZE;
            (point.x + (width - w).max(0) / 2, point.y + (height - h).max(0) / 2)
        };
        let accepted = unsafe { SetWindowPos(window, null_mut(), x, y, width, height, flags) } != 0;
        if !accepted { crate::log::warn("Display: window rejected the selected monitor"); }
        else {
            let mut class = [0u16; 64];
            let length = unsafe { GetClassNameW(window, class.as_mut_ptr(), class.len() as i32) }.max(0) as usize;
            crate::log::info(&format!("window reshaped: class={} moved to the selected display at {x},{y} full={full}",
                String::from_utf16_lossy(&class[..length])));
        }
        accepted
    }

    pub(crate) fn apply_destination(app: &tauri::AppHandle, initial: bool) {
        use tauri::Manager;
        let Some(output) = destination(app) else { return };
        if let Some(main) = app.get_window("main") {
            if let Ok(window) = main.hwnd() {
                position_window(window.0, &output, main.is_fullscreen().unwrap_or(true));
            }
        }
        if !initial { crate::launch_curtain::move_game_to_display(&output); }
    }

    /// Andrea, 22 Dec, asked by a person coming from Steam's Big Picture: while Gaming Mode is on, the screen
    /// chosen for Aster and games becomes Windows' main display, and the one that was main comes back on
    /// leaving it. Off unless the person turns it on, because Windows moves every other program with it.
    /// The screen that was main is also written to a file: after a crash or a power cut it still comes back.
    static MAIN_BEFORE: Mutex<Option<String>> = Mutex::new(None);

    /// The same physical screen, even when Windows has renumbered its outputs meanwhile.
    pub(crate) fn same_screen(id: &str, wanted: &str) -> bool { // Core: also asked by eternal/screen_choice.rs
        let monitor = |id: &str| id.split_once('|').map(|(_, monitor)| monitor.to_owned()).filter(|monitor| !monitor.is_empty());
        id == wanted || monitor(id).is_some_and(|found| Some(found) == monitor(wanted))
    }

    /// Windows' main display is the one at the origin of the desktop: every screen is shifted so that
    /// `target` lands there, all in one change.
    fn make_main(list: &[Screen], target: &Screen) -> bool {
        let Some(origin) = read(&target.gdi_name, ENUM_CURRENT_SETTINGS).map(|mode| unsafe { mode.Anonymous1.Anonymous2.dmPosition }) else { return false };
        for screen in list {
            let Some(mut mode) = read(&screen.gdi_name, ENUM_CURRENT_SETTINGS) else { return false };
            mode.dmFields = DM_POSITION;
            mode.dmDriverExtra = 0;
            unsafe {
                mode.Anonymous1.Anonymous2.dmPosition.x -= origin.x;
                mode.Anonymous1.Anonymous2.dmPosition.y -= origin.y;
            }
            let flags = CDS_UPDATEREGISTRY | CDS_NORESET | if screen.id == target.id { CDS_SET_PRIMARY } else { 0 };
            if unsafe { ChangeDisplaySettingsExW(screen.gdi_name.as_ptr(), &mode, null_mut(), flags, null()) } != DISP_CHANGE_SUCCESSFUL { return false; }
        }
        unsafe { ChangeDisplaySettingsExW(null(), null(), null_mut(), 0, null()) == DISP_CHANGE_SUCCESSFUL }
    }

    /// Aster is being uninstalled: the screen that was Windows' main one, when an Aster that was ended could not give it back.
    pub(crate) fn leave(data: &std::path::Path) {
        give_hdr_back(&data.join(HDR_NOTE));
        let file = data.join("main-display-before.txt");
        let Ok(id) = std::fs::read_to_string(&file) else { return };
        let list = screens();
        if let Some(old) = list.iter().find(|screen| same_screen(&screen.id, id.trim())) {
            if !old.primary && !make_main(&list, old) { return; }
            let _ = std::fs::remove_file(&file);
        }
    }

    /// Called when Gaming Mode starts or ends, when the settings change and when Aster closes (`leaving`).
    pub(crate) fn sync_main(app: &tauri::AppHandle, leaving: bool) {
        use tauri::Manager;
        let Some(state) = app.try_state::<crate::store::AppState>() else { return };
        let file = state.dir().join("main-display-before.txt");
        let asked = state.user.lock().ok().is_some_and(|user| user.settings.aster.as_ref()
            .and_then(|aster| aster.get("outputMainInGaming")).and_then(|value| value.as_bool()) == Some(true));
        let output = destination(app).filter(|_| asked && !leaving && crate::gaming_mode::active() && !crate::gaming_mode::streaming_session());
        let Ok(mut before) = MAIN_BEFORE.lock() else { return };
        if before.is_none() {
            *before = std::fs::read_to_string(&file).ok().map(|id| id.trim().to_owned()).filter(|id| !id.is_empty());
        }
        if output.is_none() && before.is_none() { return; }
        let list = screens();
        let moved = match output.as_deref().and_then(|output| list.iter().find(|screen| same_screen(&screen.id, output))) {
            Some(target) => {
                if target.primary { return; }
                if before.is_none() {
                    let Some(main) = list.iter().find(|screen| screen.primary) else { return };
                    *before = Some(main.id.clone());
                    if let Err(error) = crate::store::write_whole(&file, main.id.as_bytes()) {
                        crate::log::warn(&format!("display: the main display could not be written down, left as it is ({error})"));
                        *before = None;
                        return;
                    }
                }
                let done = make_main(&list, target);
                crate::log::info(&format!("display: «{}» made Windows' main display for Gaming Mode: {}", target.name, if done { "done" } else { "Windows refused" }));
                done
            }
            None => {
                // Core 3.4.0 (code check N0710): the screen that was main is forgotten only once it is main again. While the old
                // screen is off or unplugged, Windows refuses, or a streaming session has the screen detached, it stays in memory
                // and in the file, so a later call or a restart gives it back.
                let Some(id) = before.clone() else { return };
                if crate::gaming_mode::streaming_session() && !leaving {
                    crate::log::info("display: a streaming session is on; Windows' main display is given back after it");
                    return;
                }
                let Some(old) = list.iter().find(|screen| same_screen(&screen.id, &id)) else {
                    crate::log::info("display: the screen that was Windows' main display is not connected; kept to give back later");
                    return;
                };
                // Aster 1.3.5: neither the old one nor Aster's is the main one: the person chose another meanwhile. Core 3.4.0 (N0710):
                // forgotten only once it is main again (or he chose another); Windows refusing keeps it to try again.
                let other = !old.primary && destination(app).as_deref()
                    .and_then(|ours| list.iter().find(|screen| same_screen(&screen.id, ours))).is_some_and(|ours| !ours.primary);
                let back = !old.primary && !other;
                let done = !back || make_main(&list, old);
                if done { *before = None; let _ = std::fs::remove_file(&file); }
                if !back { return; }
                crate::log::info(&format!("display: «{}» is Windows' main display again: {}", old.name, if done { "done" } else { "Windows refused; kept to try again" }));
                done
            }
        };
        drop(before);
        // Every screen has new coordinates: Aster and the game are put back on theirs.
        if moved && !leaving { apply_destination(app, false); }
    }

    // Only the launch that changed HDR owns its restoration. Never retain monitor handles
    // across a mode change; rediscover the exact physical output on exit.
    // On the disk too, before Windows is told: after a crash or a power cut the next start gives it back.
    struct GameChange { display: String, original: bool }
    const HDR_NOTE: &str = "game-hdr-before.txt";
    fn hdr_note() -> std::path::PathBuf { crate::paths::get().data().join(HDR_NOTE) }

    /// Two lines for each screen: "1" or "0" for the HDR it had before a game, then the screen. A screen that is
    /// away keeps its own, and never stops the others.
    fn read_hdr_note(note: &std::path::Path) -> std::io::Result<Vec<(String, String)>> {
        match std::fs::read_to_string(note) {
            Ok(text) => {
                let lines: Vec<&str> = text.lines().collect();
                Ok(lines.chunks_exact(2).map(|one| (one[0].to_owned(), one[1].trim().to_owned())).collect())
            }
            Err(error) if error.kind() == std::io::ErrorKind::NotFound => Ok(Vec::new()),
            Err(error) => Err(error),
        }
    }

    fn write_hdr_note(note: &std::path::Path, owed: &[(String, String)]) -> std::io::Result<()> {
        if owed.is_empty() {
            return match std::fs::remove_file(note) {
                Err(error) if error.kind() != std::io::ErrorKind::NotFound => Err(error),
                _ => Ok(()),
            };
        }
        let text: String = owed.iter().map(|(original, display)| format!("{original}\n{display}\n")).collect();
        crate::store::write_whole(note, text.as_bytes())
    }

    /// The HDR Windows had before a game, from the note. True when nothing is left to give back.
    fn give_hdr_back(note: &std::path::Path) -> bool {
        let Ok(mut owed) = read_hdr_note(note) else { return false };
        let before = owed.len();
        if before > 0 {
            let list = screens();
            owed.retain(|(original, display)| {
                let back = || {
                    let target = list.iter().find(|screen| same_screen(&screen.id, display))?.hdr_target.as_ref()?;
                    let (current, kind) = hdr_state(target)?;
                    let original = original == "1";
                    Some(current == original || set_color_state(target, kind, original))
                };
                !back().unwrap_or(false)
            });
        }
        if (owed.len() < before || owed.is_empty()) && write_hdr_note(note, &owed).is_err() { return false; }
        owed.is_empty()
    }

    /// At the start: what an Aster that did not end by itself could not give back.
    pub(crate) fn start() {
        std::thread::spawn(|| {
            let Ok(slot) = GAME_HDR.lock() else { return };
            if slot.is_none() && !give_hdr_back(&hdr_note()) { crate::log::warn("HDR: the one from before the last game is not back yet"); }
        });
    }
    static GAME_HDR: Mutex<Option<GameChange>> = Mutex::new(None);

    pub(crate) struct GameHdr;
    impl Drop for GameHdr {
        fn drop(&mut self) {
            if let Ok(mut preview) = PREVIEW.lock() { restore_game_hdr(&mut preview); }
        }
    }

    fn restore_game_hdr(preview: &mut Option<Preview>) {
        let Some(change) = GAME_HDR.lock().ok().and_then(|mut slot| slot.take()) else { return };
        // If a player is previewing another HDR setting, keep their preview alive. On
        // cancellation it must restore the desktop, not the override of the departed game.
        if let Some(trial) = preview.as_mut().filter(|trial| trial.display == change.display) {
            if let DisplayChange::Hdr { original, .. } = &mut trial.change {
                *original = change.original;
                if let Ok(mut owed) = read_hdr_note(&hdr_note()) {
                    owed.retain(|(_, display)| !same_screen(display, &change.display));
                    let _ = write_hdr_note(&hdr_note(), &owed);
                }
                return;
            }
        }
        // Aster 1.3.5: the HDR from before the game is on the disk too; a screen that is off or away keeps the note, and the
        // next start or game gives it back.
        if give_hdr_back(&hdr_note()) { return; }
        // Core 3.4.0 (code check N0711): the TV is off or not found yet. The change goes back in the slot (a new game's HDR
        // waits while it is there) and is tried again for a few minutes, instead of waiting for the next start.
        if active_screen(&screens(), Some(&change.display)).ok().and_then(|s| s.hdr_target).is_some() {
            crate::log::warn("HDR: the original display does not take it back yet");
            return;
        }
        crate::log::warn("[core:display] the game's screen isn't there to put HDR back; trying again as screens come back");
        if let Ok(mut slot) = GAME_HDR.lock() { if slot.is_none() { *slot = Some(change); } }
        retry_game_hdr();
    }

    /// Core 3.4.0 (N0711): one background retry at a time, every 5 s for up to 3 minutes, while a game's HDR change waits.
    fn retry_game_hdr() {
        static RETRYING: std::sync::atomic::AtomicBool = std::sync::atomic::AtomicBool::new(false);
        if RETRYING.swap(true, std::sync::atomic::Ordering::AcqRel) { return; }
        std::thread::spawn(|| {
            for _ in 0..36 {
                std::thread::sleep(std::time::Duration::from_secs(5));
                let waiting = GAME_HDR.lock().ok().and_then(|slot| slot.as_ref().map(|change| change.display.clone()));
                let Some(display) = waiting else { break };
                if active_screen(&screens(), Some(&display)).ok().and_then(|screen| screen.hdr_target).is_none() { continue; }
                RETRYING.store(false, std::sync::atomic::Ordering::Release);
                if let Ok(mut preview) = PREVIEW.lock() { restore_game_hdr(&mut preview); }
                crate::log::info("[core:display] the game's screen is back; HDR put back as it was");
                return;
            }
            // Given up: the slot is freed so the next game's own HDR choice still works.
            if let Ok(mut slot) = GAME_HDR.lock() {
                if slot.take().is_some() { crate::log::warn("[core:display] the game's screen didn't come back in 3 minutes; HDR left as it is"); }
            }
            RETRYING.store(false, std::sync::atomic::Ordering::Release);
        });
    }

    pub(crate) fn game_hdr(app: &tauri::AppHandle, game: &crate::model::Game) -> Option<GameHdr> {
        use tauri::Manager;
        if !game.installed || game.is_app() { return None; }
        let state = app.state::<crate::store::AppState>();
        let enabled = {
            let user = state.user.lock().ok()?;
            let aster = user.settings.aster.as_ref()?;
            // Core: its own HDR per game (src/eternal/game/hdr.ts) switches the display; this one only in Aster mode.
            if !crate::eternal::aster_guards::aster_mode(aster) { return None; }
            let chosen = aster.get("gameHdr")?.get(&game.id)?.as_bool()?;
            chosen
        };
        if state.running.lock().ok()?.iter().any(|entry| entry.id == game.id)
            || crate::gaming_mode::streaming_session() { return None; }
        let preview = PREVIEW.lock().ok()?;
        let mut slot = GAME_HDR.lock().ok()?;
        if preview.is_some() || slot.is_some() { return None; }
        give_hdr_back(&hdr_note());
        let list = screens();
        let screen = output_screen(&list, destination(app).as_deref())?;
        let target = screen.hdr_target.as_ref()?;
        let (original, kind) = hdr_state(target)?;
        if original == enabled { return None; }
        let note = hdr_note();
        let mut owed = read_hdr_note(&note).ok()?;
        // Not given back yet on this very screen: what it shows now is not what it had.
        if owed.iter().any(|(_, display)| same_screen(display, &screen.id)) { return None; }
        owed.push((u8::from(original).to_string(), screen.id.clone()));
        if write_hdr_note(&note, &owed).is_err() { return None; }
        if !set_color_state(target, kind, enabled) {
            owed.pop();
            let _ = write_hdr_note(&note, &owed);
            crate::log::warn("HDR: Windows rejected the per-game setting");
            return None;
        }
        *slot = Some(GameChange { display: screen.id.clone(), original });
        for _ in 0..10 {
            std::thread::sleep(Duration::from_millis(50));
            let list = screens();
            let current = active_screen(&list, Some(&screen.id)).ok().and_then(|s| s.hdr_target);
            if current.as_ref().and_then(hdr_state).is_some_and(|(value, _)| value == enabled) {
                crate::log::info(&format!("HDR: {} temporarily set to {enabled}", game.id));
                return Some(GameHdr);
            }
        }
        // Keep ownership even when the display is still resynchronizing.
        crate::log::warn("HDR: awaiting driver confirmation after game launch");
        Some(GameHdr)
    }

    /// Whether the screen this window is on shows HDR now.
    pub(crate) fn hdr_on(window: isize) -> bool {
        use windows_sys::Win32::Graphics::Gdi::{GetMonitorInfoW, MonitorFromWindow, MONITORINFO, MONITORINFOEXW, MONITOR_DEFAULTTONEAREST};
        let mut info = MONITORINFOEXW::default();
        info.monitorInfo.cbSize = size_of::<MONITORINFOEXW>() as u32;
        let monitor = unsafe { MonitorFromWindow(window as _, MONITOR_DEFAULTTONEAREST) };
        if unsafe { GetMonitorInfoW(monitor, (&mut info as *mut MONITORINFOEXW).cast::<MONITORINFO>()) } == 0 { return false; }
        let name = |text: &[u16; 32]| text.iter().copied().take_while(|&unit| unit != 0).collect::<Vec<_>>();
        screens().iter().find(|screen| name(&screen.gdi_name) == name(&info.szDevice))
            .and_then(|screen| hdr_state(screen.hdr_target.as_ref()?)).is_some_and(|(on, _)| on)
    }

    pub fn revert() {
        if let Ok(mut state) = PREVIEW.lock() {
            if let Some(trial) = state.take() { restore(&trial); }
            restore_game_hdr(&mut state);
        }
    }

    #[test]
    fn delayed_finish_for_another_display_keeps_the_current_preview() {
        let mut state = Some(Preview {
            display: "display-b".into(),
            change: DisplayChange::Mode { original: DEVMODEW::default(), applied: DEVMODEW::default() },
            expires_at: Instant::now() + PREVIEW_TIME,
        });
        assert!(matches!(take_preview(&mut state, Some("display-a")), Err(DISPLAY_CHANGED)));
        assert_eq!(state.as_ref().unwrap().display, "display-b");
        assert_eq!(take_preview(&mut state, Some("display-b")).unwrap().unwrap().display, "display-b");
        assert!(state.is_none());
    }

    #[test]
    fn active_modes_reject_invalid_modes_and_removed_targets() {
        let snapshot = settings(None).expect("the test needs an active Windows display");
        assert!(!snapshot.preview);
        assert!(snapshot.displays.iter().any(|display| display.id == snapshot.selected_display));
        assert!(snapshot.modes.contains(&snapshot.current));
        assert!(snapshot.modes.windows(2).all(|pair| pair[0] < pair[1]));
        let invalid = DisplayMode { width: 2, height: 2, hz: 999 };
        assert!(matches!(preview(invalid, Some(&snapshot.selected_display), Some(snapshot.current)), Err(UNSUPPORTED)));
        assert!(matches!(preview(snapshot.current, Some("disconnected-display"), None), Err(DISPLAY_CHANGED)));
        assert!(matches!(set_hdr("disconnected-display", false, true), Err(DISPLAY_CHANGED)));
        assert_eq!(settings(Some(&snapshot.selected_display)).unwrap().current, snapshot.current);
    }
}

#[cfg(windows)]
pub(crate) use native::{apply_destination, core_screens, destination, game_hdr, hdr_on, leave, on_hdmi, position_window, same_screen, start, sync_main}; // Core: core_screens, same_screen

/// Physical output pixels, independent of the emulator's internal rendering scale.
pub(crate) fn launch_resolution(app: &tauri::AppHandle) -> Option<(u32, u32)> {
    use tauri::Manager;
    #[cfg(windows)]
    if let Some(output) = destination(app).filter(|_| !crate::gaming_mode::streaming_session()) {
        if let Some(size) = native::output_size(&output) { return Some(size); }
    }
    let monitor = app.get_window("main")?.current_monitor().ok()??;
    Some((monitor.size().width, monitor.size().height))
}

#[cfg(windows)]
impl native::GameHdr {
    pub(crate) fn track(self, app: tauri::AppHandle, id: String) {
        use tauri::Manager;
        // The launcher's running row covers both startup and play, including launcher handoff.
        tauri::async_runtime::spawn(async move {
            let restore = self;
            let state = app.state::<crate::store::AppState>();
            while state.running.lock().is_ok_and(|rows| rows.iter().any(|game| game.id == id)) {
                tokio::time::sleep(std::time::Duration::from_millis(500)).await;
            }
            let _ = tauri::async_runtime::spawn_blocking(move || drop(restore)).await;
        });
    }
}

/// The refresh rate (Hz) the game's screen runs at now. Blocking: workers only.
pub(crate) fn launch_refresh(app: &tauri::AppHandle) -> Option<u32> {
    #[cfg(windows)]
    { let output = destination(app); read_modes(output).ok().map(|modes| modes.current.hz).filter(|hz| *hz > 1) }
    #[cfg(not(windows))]
    { let _ = app; None }
}

// Blocking snapshot for workers only. The diagnostics export already runs on a worker.
pub(crate) fn read_modes(display: Option<String>) -> Result<DisplayModes, &'static str> {
    #[cfg(windows)] { native::settings(display.as_deref()) }
    #[cfg(not(windows))] { let _ = display; Err(UNAVAILABLE) }
}

#[tauri::command]
pub async fn display_modes(display: Option<String>) -> Result<DisplayModes, &'static str> {
    // Enumerating modes and HDR may wait for a driver or an active preview. Keep the UI responsive.
    let requested = std::time::Instant::now();
    tauri::async_runtime::spawn_blocking(move || {
        let queued_ms = requested.elapsed().as_millis();
        let result = read_modes(display);
        let elapsed_ms = requested.elapsed().as_millis();
        if elapsed_ms >= 50 {
            crate::log::info(&format!("display modes slow elapsed_ms={elapsed_ms} queued_ms={queued_ms} ok={}", result.is_ok()));
        }
        result
    }).await.map_err(|_| UNAVAILABLE)?
}

#[tauri::command]
// Changing the mode can take seconds while the screen resyncs: off the interface thread, like HDR.
pub async fn preview_display_mode(mode: DisplayMode, display: Option<String>, expected: Option<DisplayMode>) -> Result<DisplayModes, &'static str> {
    #[cfg(windows)] {
        tauri::async_runtime::spawn_blocking(move || native::preview(mode, display.as_deref(), expected))
            .await.map_err(|_| UNAVAILABLE)?
    }
    #[cfg(not(windows))] { let _ = (mode, display, expected); Err(UNAVAILABLE) }
}

#[tauri::command]
pub async fn finish_display_mode(keep: bool, display: Option<String>) -> Result<DisplayModes, &'static str> {
    #[cfg(windows)] {
        tauri::async_runtime::spawn_blocking(move || native::finish(keep, display.as_deref()))
            .await.map_err(|_| UNAVAILABLE)?
    }
    #[cfg(not(windows))] { let _ = (keep, display); Err(UNAVAILABLE) }
}

#[tauri::command]
pub async fn set_display_hdr(display: String, expected: bool, enabled: bool) -> Result<DisplayModes, &'static str> {
    #[cfg(windows)] {
        tauri::async_runtime::spawn_blocking(move || native::set_hdr(&display, expected, enabled))
            .await.map_err(|_| HDR_FAILED)?
    }
    #[cfg(not(windows))] { let _ = (display, expected, enabled); Err(HDR_UNAVAILABLE) }
}

pub fn revert() {
    #[cfg(windows)]
    native::revert();
}

#[cfg(windows)]
pub(crate) fn virtual_display_attached() -> bool {
    native::virtual_display_attached()
}
