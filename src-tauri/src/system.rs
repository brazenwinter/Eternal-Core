use serde::Serialize;
use tauri::AppHandle;

#[derive(Default, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct Power {
    pub has_battery: bool,
    pub percent: Option<u8>,
    pub charging: bool,
}

#[cfg(windows)]
pub fn power() -> Power {
    use windows_sys::Win32::System::Power::{GetSystemPowerStatus, SYSTEM_POWER_STATUS};
    let mut s: SYSTEM_POWER_STATUS = unsafe { std::mem::zeroed() };
    if unsafe { GetSystemPowerStatus(&mut s) } == 0 {
        return Power::default();
    }
    const CHARGING: u8 = 0x08;
    const NO_BATTERY: u8 = 0x80;
    if s.BatteryFlag & NO_BATTERY != 0 {
        return Power::default();
    }
    Power {
        has_battery: true,
        percent: (s.BatteryLifePercent <= 100).then_some(s.BatteryLifePercent),
        charging: s.BatteryFlag & CHARGING != 0,
    }
}

#[cfg(not(windows))]
pub fn power() -> Power {
    Power::default()
}

/// What the control center can show and change. Anything the device lacks stays empty.
#[derive(Default, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct Quick {
    /// 0–100; empty without an output device.
    pub volume: Option<u8>,
    pub muted: bool,
    /// 0–100; empty when the screen can't be dimmed from here, like an external monitor.
    pub brightness: Option<u8>,
    /// Empty without a Wi-Fi adapter.
    pub wifi: Option<Wifi>,
}

#[derive(Serialize)]
#[serde(rename_all = "camelCase")]
pub struct Wifi {
    pub connected: bool,
    pub name: Option<String>,
    /// Signal quality, 0–100.
    pub signal: Option<u8>,
}

#[cfg(windows)]
pub fn quick() -> Quick {
    let (volume, muted) = controls::volume().map_or((None, false), |(v, m)| (Some(v), m));
    Quick { volume, muted, brightness: controls::brightness(), wifi: controls::wifi() }
}

#[cfg(not(windows))]
pub fn quick() -> Quick {
    Quick::default()
}

#[cfg(windows)]
pub use controls::set_brightness;

#[cfg(not(windows))]
pub fn set_brightness(_: u8) -> Result<u8, String> {
    Err("The active screen does not support Windows brightness control".into())
}

/// Volume through Core Audio, the built-in panel's brightness through WMI, Wi-Fi through
/// the WLAN API. Commands call these on worker threads, each joining COM for the call.
#[cfg(windows)]
mod controls {
    use windows::core::{w, BSTR};
    use windows::Win32::Media::Audio::Endpoints::IAudioEndpointVolume;
    use windows::Win32::Media::Audio::{eConsole, eRender, IMMDeviceEnumerator, MMDeviceEnumerator};
    use windows::Win32::System::Com::{CoCreateInstance, CLSCTX_ALL};
    use windows::Win32::System::Variant::{VARIANT_0_0, VT_I4, VT_UI1, VT_UI4};
    use windows::Win32::System::Wmi::{IWbemClassObject, IWbemContext, IWbemServices, WBEM_GENERIC_FLAG_TYPE};

    use super::Wifi;
    use crate::wmi::{connect as wmi, matching_row, property, string_property, variant, Com};

    const BRIGHTNESS_UNSUPPORTED: &str = "The active screen does not support Windows brightness control";
    const BRIGHTNESS_UNCONFIRMED: &str = "Windows did not confirm the brightness change";
    const BRIGHTNESS_QUERY: &str = "SELECT InstanceName, CurrentBrightness FROM WmiMonitorBrightness WHERE Active = TRUE";
    const BRIGHTNESS_METHODS: &str = "SELECT * FROM WmiMonitorBrightnessMethods WHERE Active = TRUE";

    fn speakers() -> windows::core::Result<IAudioEndpointVolume> {
        unsafe {
            let devices: IMMDeviceEnumerator = CoCreateInstance(&MMDeviceEnumerator, None, CLSCTX_ALL)?;
            devices.GetDefaultAudioEndpoint(eRender, eConsole)?.Activate(CLSCTX_ALL, None)
        }
    }

    pub fn volume() -> Option<(u8, bool)> {
        let _com = Com::join();
        let out = speakers().ok()?;
        unsafe {
            let volume = (out.GetMasterVolumeLevelScalar().ok()? * 100.0).round() as u8;
            let muted = out.GetMute().ok()?.as_bool() || volume == 0;
            Some((if muted { 0 } else { volume }, muted))
        }
    }

    fn current_brightness(row: &IWbemClassObject) -> Option<u8> {
        property(row, w!("CurrentBrightness"), |value| (value.vt == VT_UI1).then(|| unsafe { value.Anonymous.bVal }))
            .filter(|level| *level <= 100)
    }

    fn brightness_panel(services: &IWbemServices) -> Option<(BSTR, BSTR, u8)> {
        matching_row(services, BRIGHTNESS_QUERY, |row| {
            let name = string_property(row, w!("InstanceName"))?;
            let current = current_brightness(row)?;
            let method = matching_row(services, BRIGHTNESS_METHODS, |candidate| {
                if string_property(candidate, w!("InstanceName"))? != name { return None; }
                string_property(candidate, w!("__PATH"))
            })?;
            Some((name, method, current))
        })
    }

    /// `WmiSetBrightness` is declared `void`: a driver that follows the declaration answers with no
    /// return code at all, and that is not a refusal. Only a code other than zero is one; the level
    /// read back afterwards is what confirms the change.
    fn brightness_method_refused(value: &VARIANT_0_0) -> bool {
        unsafe {
            (value.vt == VT_I4 && value.Anonymous.lVal != 0) || (value.vt == VT_UI4 && value.Anonymous.ulVal != 0)
        }
    }

    pub fn brightness() -> Option<u8> {
        let _com = Com::join();
        let services = wmi().ok()?;
        brightness_panel(&services).map(|(_, _, current)| current)
    }

    pub fn set_brightness(level: u8) -> Result<u8, String> {
        let _com = Com::join();
        let services = wmi().map_err(|_| BRIGHTNESS_UNSUPPORTED)?;
        let (name, path, current) = brightness_panel(&services).ok_or(BRIGHTNESS_UNSUPPORTED)?;
        let level = level.min(100);
        if current == level { return Ok(current); }

        let mut changed = None;
        unsafe {
            let mut class = None;
            services
                .GetObject(&BSTR::from("WmiMonitorBrightnessMethods"), WBEM_GENERIC_FLAG_TYPE(0), None::<&IWbemContext>, Some(&mut class), None)
                .map_err(|_| BRIGHTNESS_UNSUPPORTED)?;
            let mut input = None;
            class.ok_or(BRIGHTNESS_UNSUPPORTED)?.GetMethod(w!("WmiSetBrightness"), 0, &mut input, std::ptr::null_mut())
                .map_err(|_| BRIGHTNESS_UNSUPPORTED)?;
            let params = input.ok_or(BRIGHTNESS_UNSUPPORTED)?.SpawnInstance(0).map_err(|_| BRIGHTNESS_UNSUPPORTED)?;
            // uint32 travels as VT_I4 in WMI.
            params.Put(w!("Timeout"), 0, &variant(VT_I4, |x| x.lVal = 0), 0).map_err(|_| BRIGHTNESS_UNCONFIRMED)?;
            params.Put(w!("Brightness"), 0, &variant(VT_UI1, |x| x.bVal = level), 0).map_err(|_| BRIGHTNESS_UNCONFIRMED)?;
            services
                .ExecMethod(&path, &BSTR::from("WmiSetBrightness"), WBEM_GENERIC_FLAG_TYPE(0), None::<&IWbemContext>, &params, Some(&mut changed), None)
                .map_err(|_| BRIGHTNESS_UNCONFIRMED)?;
        }
        let refused = changed.as_ref().and_then(|result| {
            property(result, w!("ReturnValue"), |value| Some(brightness_method_refused(value)))
        });
        if refused == Some(true) {
            return Err(BRIGHTNESS_UNCONFIRMED.into());
        }
        matching_row(&services, BRIGHTNESS_QUERY, |row| {
            if string_property(row, w!("InstanceName"))? != name { return None; }
            current_brightness(row)
        }).ok_or_else(|| BRIGHTNESS_UNCONFIRMED.into())
    }

    #[test]
    fn wmi_brightness_is_refused_only_by_a_return_code_other_than_zero() {
        use windows::Win32::System::Variant::VARIANT;
        for value in [variant(VT_I4, |field| field.lVal = 1), variant(VT_UI4, |field| field.ulVal = 5)] {
            assert!(unsafe { brightness_method_refused(&value.Anonymous.Anonymous) });
        }
        // No code (the method is void), or zero: the level read back decides.
        for value in [VARIANT::default(), variant(VT_I4, |field| field.lVal = 0), variant(VT_UI4, |field| field.ulVal = 0)] {
            assert!(!unsafe { brightness_method_refused(&value.Anonymous.Anonymous) });
        }
    }

    /// The connected network's name and signal. Windows 11 hides the name from apps without
    /// location access; the rest still comes through.
    pub fn wifi() -> Option<Wifi> {
        use std::ptr::{null, null_mut};
        use windows_sys::Win32::NetworkManagement::WiFi::{
            wlan_interface_state_connected, wlan_intf_opcode_current_connection, WlanCloseHandle, WlanEnumInterfaces, WlanFreeMemory, WlanOpenHandle,
            WlanQueryInterface, WLAN_CONNECTION_ATTRIBUTES, WLAN_INTERFACE_INFO_LIST,
        };
        unsafe {
            let (mut version, mut handle) = (0, null_mut());
            if WlanOpenHandle(2, null(), &mut version, &mut handle) != 0 {
                return None;
            }
            let mut list: *mut WLAN_INTERFACE_INFO_LIST = null_mut();
            let mut found = None;
            if WlanEnumInterfaces(handle, null(), &mut list) == 0 && !list.is_null() {
                let items = std::slice::from_raw_parts((*list).InterfaceInfo.as_ptr(), (*list).dwNumberOfItems as usize);
                if !items.is_empty() {
                    let mut wifi = Wifi { connected: false, name: None, signal: None };
                    if let Some(item) = items.iter().find(|i| i.isState == wlan_interface_state_connected) {
                        wifi.connected = true;
                        let (mut size, mut data) = (0, null_mut());
                        if WlanQueryInterface(handle, &item.InterfaceGuid, wlan_intf_opcode_current_connection, null(), &mut size, &mut data, null_mut()) == 0
                            && !data.is_null()
                        {
                            let link = &(*(data as *const WLAN_CONNECTION_ATTRIBUTES)).wlanAssociationAttributes;
                            let ssid = &link.dot11Ssid.ucSSID[..(link.dot11Ssid.uSSIDLength as usize).min(32)];
                            wifi.name = Some(String::from_utf8_lossy(ssid).to_string()).filter(|n| !n.is_empty());
                            wifi.signal = Some(link.wlanSignalQuality.min(100) as u8);
                            WlanFreeMemory(data);
                        }
                    }
                    found = Some(wifi);
                }
                WlanFreeMemory(list as _);
            }
            WlanCloseHandle(handle, null());
            found
        }
    }
}

/// Sleep, never hibernation, with the power plan and the wake timers as they are. Windows answers only
/// once the PC is awake again, so this returns after the sleep.
#[cfg(windows)]
fn sleep() -> Result<(), String> {
    crate::log::info("power: sleep asked from Aster");
    if unsafe { windows_sys::Win32::System::Power::SetSuspendState(false, false, false) } {
        return Ok(());
    }
    crate::log::warn(&format!("power: Windows refused to sleep ({})", std::io::Error::last_os_error()));
    // Announced and then given up: a sleep that did not come must not go on being counted.
    nap_over();
    Err("Windows could not put the PC to sleep".into())
}

#[cfg(not(windows))]
fn sleep() -> Result<(), String> {
    Err("Windows could not put the PC to sleep".into())
}

/// Whether one of Aster's own windows is the one in front. Empty while no window is, as on the lock screen.
#[cfg(windows)]
fn aster_in_front() -> Option<bool> {
    use windows_sys::Win32::UI::WindowsAndMessaging::{GetForegroundWindow, GetWindowThreadProcessId};
    unsafe {
        let front = GetForegroundWindow();
        if front.is_null() { return None; }
        let mut pid = 0;
        GetWindowThreadProcessId(front, &mut pid);
        Some(pid == std::process::id())
    }
}

/// The PC's sleeps since Aster started, the last one still open while it goes to sleep. The clocks of a program go on
/// during them: without this a game left open overnight would have been played all night.
static NAPS: std::sync::Mutex<Vec<(std::time::Instant, Option<std::time::Instant>)>> = std::sync::Mutex::new(Vec::new());

fn asleep_within(naps: &[(std::time::Instant, Option<std::time::Instant>)], from: std::time::Instant, to: std::time::Instant) -> std::time::Duration {
    naps.iter().map(|&(slept, woke)| woke.unwrap_or(to).min(to).saturating_duration_since(slept.max(from))).sum()
}

/// How long the PC slept between these two moments.
pub(crate) fn asleep(from: std::time::Instant, to: std::time::Instant) -> std::time::Duration {
    asleep_within(&NAPS.lock().unwrap_or_else(|e| e.into_inner()), from, to)
}

/// Some games do not survive a sleep, with the graphics card taken from under them. What ends in the first minutes after
/// one says nothing about what Aster has put in the game.
pub(crate) fn woke_lately() -> bool {
    let lately = |at: std::time::Instant| at.elapsed() < std::time::Duration::from_secs(180);
    let Some(woke) = NAPS.lock().unwrap_or_else(|e| e.into_inner()).last().map(|(_, woke)| *woke) else { return false };
    woke.is_none_or(lately) || LIT.lock().unwrap_or_else(|e| e.into_inner()).is_some_and(lately)
}

/// When the screen last came on. The PC can wake by itself, or wait at the lock screen: the game has its screen back only then.
static LIT: std::sync::Mutex<Option<std::time::Instant>> = std::sync::Mutex::new(None);

#[test]
fn the_time_the_pc_slept_is_told_from_the_time_played() {
    use std::time::Duration;
    let start = std::time::Instant::now();
    let at = |seconds| start + Duration::from_secs(seconds);
    let naps = [(at(100), Some(at(400))), (at(1000), Some(at(5000)))];
    assert_eq!(asleep_within(&naps, at(0), at(6000)), Duration::from_secs(4300));
    // Before the game, across its start, and across its end.
    assert_eq!(asleep_within(&naps, at(500), at(900)), Duration::ZERO);
    assert_eq!(asleep_within(&naps, at(200), at(900)), Duration::from_secs(200));
    assert_eq!(asleep_within(&naps, at(200), at(2000)), Duration::from_secs(1200));
    assert_eq!(asleep_within(&[(at(100), None)], at(0), at(250)), Duration::from_secs(150));
}

#[cfg(windows)]
static WAKING: std::sync::OnceLock<AppHandle> = std::sync::OnceLock::new();
/// Aster was in front at the sleep and is still to be shown again. Kept until that is done: the PC can wake by
/// itself, with the screen off or on the lock screen, and go back to sleep before anyone sees it.
#[cfg(windows)]
static TO_SHOW_AGAIN: std::sync::atomic::AtomicBool = std::sync::atomic::AtomicBool::new(false);
/// One more at each sleep and each wake: what an earlier wake was still waiting to do is dropped.
#[cfg(windows)]
static POWER_EVENTS: std::sync::atomic::AtomicU32 = std::sync::atomic::AtomicU32::new(0);
/// The screen as Windows reports it since the last sleep, and whether a person woke the PC (not a timer).
#[cfg(windows)]
static SCREEN_ON: std::sync::atomic::AtomicBool = std::sync::atomic::AtomicBool::new(false);
#[cfg(windows)]
static WOKEN_BY_SOMEONE: std::sync::atomic::AtomicBool = std::sync::atomic::AtomicBool::new(false);
#[cfg(windows)]
const CONSOLE_DISPLAY_STATE: windows_sys::core::GUID = windows_sys::core::GUID::from_u128(0x6fe69556_704a_47a0_8f24_c28d936fda47);

/// Aster's opening plays again when the PC wakes with Aster in front (Andrea, 27 Dec): "cover" before the
/// sleep, so the screen of before is not seen first, then "play", or "off" when Aster is not to be shown.
#[cfg(windows)]
fn wake_intro(step: &str) {
    use tauri::Emitter;
    if let Some(app) = WAKING.get() { let _ = app.emit_to("main", "aster:wake-intro", step); }
}

/// Follows the PC going to sleep and waking, whoever asked for the sleep (Aster's menu, the power button, a
/// laptop's lid). Aster in front when the PC went to sleep is in front again when it wakes; a game or another
/// program in front is left where it was.
#[cfg(windows)]
pub fn watch_sleep(app: &AppHandle) {
    use windows_sys::Win32::System::Power::{PowerRegisterSuspendResumeNotification, PowerSettingRegisterNotification, DEVICE_NOTIFY_SUBSCRIBE_PARAMETERS};
    use windows_sys::Win32::UI::WindowsAndMessaging::DEVICE_NOTIFY_CALLBACK;
    if WAKING.set(app.clone()).is_err() { return; }
    // Windows reads these for as long as it reports to Aster: until Aster closes.
    let report: *mut DEVICE_NOTIFY_SUBSCRIBE_PARAMETERS =
        Box::leak(Box::new(DEVICE_NOTIFY_SUBSCRIBE_PARAMETERS { Callback: Some(sleep_changed), Context: std::ptr::null_mut() }));
    let mut registration = std::ptr::null_mut();
    let error = unsafe { PowerRegisterSuspendResumeNotification(DEVICE_NOTIFY_CALLBACK, report.cast(), &mut registration) };
    if error != 0 { crate::log::warn(&format!("power: sleep and wake are not followed (error {error})")); }
    let mut screen = std::ptr::null_mut();
    let error = unsafe { PowerSettingRegisterNotification(&CONSOLE_DISPLAY_STATE, DEVICE_NOTIFY_CALLBACK, report.cast(), &mut screen) };
    if error != 0 { crate::log::warn(&format!("power: the screen's state is not followed (error {error})")); }
}

#[cfg(not(windows))]
pub fn watch_sleep(_: &AppHandle) {}

/// The sleep still open is over: the games left open are told how long it was.
#[cfg(windows)]
fn nap_over() {
    let nap = NAPS.lock().unwrap_or_else(|e| e.into_inner()).last_mut().filter(|(_, woke)| woke.is_none()).map(|(slept, woke)| {
        let now = std::time::Instant::now();
        *woke = Some(now);
        now.saturating_duration_since(*slept)
    });
    let Some(nap) = nap else { return };
    crate::log::info(&format!("power: slept for {} s", nap.as_secs()));
    let _ = std::thread::Builder::new().name("Aster slept".into()).spawn(move || if let Some(app) = WAKING.get() { crate::launcher::slept(app, nap); });
}

/// Some PCs, handhelds above all, may sleep without telling their programs. The game tracker waits a few seconds at a
/// time: a wait that took over a minute was a sleep.
#[cfg(windows)]
pub(crate) fn waited(app: &AppHandle, from: std::time::Instant, to: std::time::Instant) {
    let gap = to.saturating_duration_since(from);
    if gap < std::time::Duration::from_secs(60) {
        // Announced, never made and never said to be over: this thread still going round is the proof that the PC is awake.
        let open = NAPS.lock().unwrap_or_else(|e| e.into_inner()).last()
            .is_some_and(|(slept, woke)| woke.is_none() && from.saturating_duration_since(*slept) > std::time::Duration::from_secs(60));
        if open { nap_over(); }
        return;
    }
    {
        let mut naps = NAPS.lock().unwrap_or_else(|e| e.into_inner());
        // Windows did tell about this one.
        if !asleep_within(&naps, from, to).is_zero() { return; }
        naps.push((from, Some(to)));
    }
    crate::log::info(&format!("power: a sleep Windows did not tell about, {} s", gap.as_secs()));
    crate::launcher::slept(app, gap);
}

#[cfg(windows)]
unsafe extern "system" fn sleep_changed(_context: *const core::ffi::c_void, kind: u32, setting: *const core::ffi::c_void) -> u32 {
    use std::sync::atomic::Ordering;
    use windows_sys::Win32::System::Power::POWERBROADCAST_SETTING;
    use windows_sys::Win32::UI::WindowsAndMessaging::{PBT_APMRESUMEAUTOMATIC, PBT_APMRESUMESUSPEND, PBT_APMSUSPEND, PBT_POWERSETTINGCHANGE};
    if kind == PBT_POWERSETTINGCHANGE {
        // Only the screen's state is asked for: 0 off, 1 on, 2 dimmed.
        let Some(setting) = (unsafe { setting.cast::<POWERBROADCAST_SETTING>().as_ref() }) else { return 0 };
        let on = setting.Data[0] != 0;
        let changed = SCREEN_ON.swap(on, Ordering::AcqRel) != on;
        if changed && on { *LIT.lock().unwrap_or_else(|e| e.into_inner()) = Some(std::time::Instant::now()); }
        if changed && TO_SHOW_AGAIN.load(Ordering::Acquire) {
            crate::log::info(&format!("power: screen on={on}"));
        }
    } else if kind == PBT_APMRESUMESUSPEND {
        WOKEN_BY_SOMEONE.store(true, Ordering::Release);
        nap_over();
    } else if kind == PBT_APMSUSPEND {
        let front = aster_in_front() == Some(true) || TO_SHOW_AGAIN.load(Ordering::Acquire);
        TO_SHOW_AGAIN.store(front, Ordering::Release);
        POWER_EVENTS.fetch_add(1, Ordering::AcqRel);
        SCREEN_ON.store(false, Ordering::Release);
        WOKEN_BY_SOMEONE.store(false, Ordering::Release);
        {
            let mut naps = NAPS.lock().unwrap_or_else(|e| e.into_inner());
            if naps.last().is_none_or(|(_, woke)| woke.is_some()) { naps.push((std::time::Instant::now(), None)); }
        }
        crate::log::info(&format!("power: the PC is going to sleep, Aster in front={front}"));
        crate::handheld::sleeping();
        // Windows gives a program up to two seconds here: enough for the page to draw the cover.
        if front { wake_intro("cover"); std::thread::sleep(std::time::Duration::from_millis(150)); }
    } else if kind == PBT_APMRESUMEAUTOMATIC {
        nap_over();
        let front = TO_SHOW_AGAIN.load(Ordering::Acquire);
        let event = POWER_EVENTS.fetch_add(1, Ordering::AcqRel) + 1;
        crate::log::info(&format!("power: the PC is awake, Aster was in front={front}"));
        // Core 3.3.0 (R1): the TV comes back on after every resume, a short sleep included (eternal/lgtv.rs).
        if let Some(app) = WAKING.get() { crate::eternal::lgtv::pc_resumed(app); }
        crate::handheld::woke();
        // Windows waits for this report to return: the window is looked after from a thread of its own.
        if front { let _ = std::thread::Builder::new().name("Aster wake".into()).spawn(move || return_after_wake(event)); }
    }
    0
}

/// After a wake the screen can still be off, and Windows can leave no window in front or show its lock screen
/// first (a window of its own, in front of Aster). Aster waits for a lit, unlocked screen with a window in front
/// and comes forward only when that window is not its own. It starts nothing.
#[cfg(windows)]
fn return_after_wake(event: u32) {
    use std::sync::atomic::Ordering;
    use std::time::{Duration, Instant};
    let Some(app) = WAKING.get() else { return };
    let superseded = || POWER_EVENTS.load(Ordering::Acquire) != event;
    let game_in_front = || unsafe { crate::launcher::foreground_is_tracked_game(windows_sys::Win32::UI::WindowsAndMessaging::GetForegroundWindow()) };
    let woke = Instant::now();
    let mut lit = None;
    let front = loop {
        std::thread::sleep(Duration::from_millis(250));
        if superseded() { return; }
        let waited = woke.elapsed();
        // Nobody signed in again: Windows puts the window back itself at the next sign-in.
        if waited > Duration::from_secs(600) { break None; }
        // A driver that never reports its screen must not cost the opening: a person woke the PC, so it is lit.
        let screen = SCREEN_ON.load(Ordering::Acquire) || (waited > Duration::from_secs(5) && WOKEN_BY_SOMEONE.load(Ordering::Acquire));
        if !screen || !crate::shell_mode::someone_could_look() { lit = None; continue; }
        lit.get_or_insert_with(Instant::now);
        // Windows needs a moment to settle which window is in front.
        if waited < Duration::from_millis(1500) { continue; }
        if let Some(front) = aster_in_front() { break Some(front); }
    };
    match front {
        Some(false) if game_in_front() => {
            wake_intro("off");
            crate::log::info("power: a game is in front after the wake, left there");
        }
        Some(front) => {
            if !front { crate::launcher::to_front(app); }
            crate::log::info(if front { "power: Aster is in front after the wake" } else { "power: Aster brought back in front after the wake" });
            // Windows calls the screen on as soon as it sends a signal. A television takes seconds to show it
            // again, and what plays meanwhile is lost.
            let lit = lit.unwrap_or_else(Instant::now);
            let hdmi = crate::display_modes::on_hdmi();
            let picture = lit + Duration::from_secs(if hdmi { 4 } else { 2 });
            loop {
                // Repeated: right after an unlock the page may not have the focus yet.
                wake_intro("cover");
                std::thread::sleep(Duration::from_millis(250));
                if superseded() { return; }
                if Instant::now() >= picture { break; }
            }
            let step = if game_in_front() { "off" } else { "play" };
            wake_intro(step);
            crate::log::info(&format!("power: opening after the wake: {step}, {} ms after the screen, hdmi={hdmi}", lit.elapsed().as_millis()));
        }
        None => {
            wake_intro("off");
            crate::log::info("power: nobody at the screen ten minutes after the wake, nothing done");
        }
    }
    if !superseded() { TO_SHOW_AGAIN.store(false, Ordering::Release); }
}

pub fn action(app: &AppHandle, action: &str) -> Result<(), String> {
    use crate::gaming_mode::{self, ModeRequest};
    let shutdown = |args: &[&str]| {
        let mut command = std::process::Command::new("shutdown");
        #[cfg(windows)]
        {
            use std::os::windows::process::CommandExt;
            // shutdown.exe is a console program. Avoid creating a console even for one frame.
            command.creation_flags(windows_sys::Win32::System::Threading::CREATE_NO_WINDOW);
        }
        command.args(args).spawn().map(|_| ()).map_err(|e| e.to_string())
    };
    match action {
        "sleep" => sleep(),
        "shutdown" => shutdown(&["/s", "/t", "0"]),
        "restart" => shutdown(&["/r", "/t", "0"]),
        "desktop" => gaming_mode::switch(app, ModeRequest::Desktop),
        "fullscreen" => gaming_mode::switch(app, ModeRequest::Gaming),
        "quit_to_desktop" => {
            static EXIT: std::sync::Mutex<()> = std::sync::Mutex::new(());
            let _exit = EXIT.try_lock().map_err(|_| "Aster is already closing")?;
            if crate::gaming_mode::active() {
                crate::launcher::close_recognized_games_for_exit(app)?;
                gaming_mode::switch(app, ModeRequest::ReleaseDesktop)?;
            }
            app.exit(0);
            Ok(())
        }
        "quit" => {
            app.exit(0);
            Ok(())
        }
        other => Err(format!("unknown action {other}")),
    }
}
