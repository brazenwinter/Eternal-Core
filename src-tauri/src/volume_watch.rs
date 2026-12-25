//! The volume in Gaming Mode (Andrea, 14 Dec).
//!
//! Without Explorer nobody answers the keyboard's volume keys and nobody shows the level. While
//! Aster owns the session this thread takes the three keys, changes the level itself and tells the
//! interface about every change of the default output, whoever made it, so it can show a notice.
//! A change made by Aster's own sliders is never reported.

use std::sync::Mutex;
use std::time::{Duration, Instant};

static OWN: Mutex<Option<Instant>> = Mutex::new(None);
/// How long after one of Aster's own writes a new level still counts as Aster's.
const OWN_WINDOW: Duration = Duration::from_millis(700);

/// Aster's own sliders are writing the output level: what follows is not to be shown.
pub fn own_change() {
    *OWN.lock().unwrap_or_else(|poison| poison.into_inner()) = Some(Instant::now());
}

/// Set when Windows reports a new default output, so the next key press goes to the new one
/// instead of the device that was just unplugged.
static OUTPUT_CHANGED: std::sync::atomic::AtomicBool = std::sync::atomic::AtomicBool::new(false);

/// The default output changed (a headset unplugged, a TV turned on): look it up again at once.
pub fn output_changed() {
    OUTPUT_CHANGED.store(true, std::sync::atomic::Ordering::Release);
}

fn own_recent(now: Instant, own: Option<Instant>) -> bool {
    own.is_some_and(|at| now.saturating_duration_since(at) < OWN_WINDOW)
}

/// Core 2.5.0: why the pill shows, or None. Pad nudges and Core's own keys always; a change made elsewhere only while
/// Core is the shell with Explorer away, or one of Core's windows is in front.
fn pill_source(points: i32, keys: bool, changed: bool, alone: bool, core_front: bool) -> Option<&'static str> {
    if points != 0 { Some("pad") }
    else if keys { Some("key") }
    else if changed && (alone || core_front) { Some("change") }
    else { None }
}

/// How long the level has to rest before a burst of changes is logged, once.
const BURST_QUIET: Duration = Duration::from_millis(900);

/// The level after one press of a volume key: two points, as Windows does.
fn stepped(level: u8, up: bool) -> u8 {
    if up { level.saturating_add(2).min(100) } else { level.saturating_sub(2) }
}

/// Home + LT / RT on the pad (Andrea, 15 Dec): `points` up or down, one for each press or repeat.
/// It works in both modes. Core 2.5.0 (2.4.0 tour, "Volume shortcut not showing overlay"): the level is shown for every
/// nudge in either mode too (the audio API never brings up Windows' own flyout), and for a change made elsewhere while
/// one of Core's windows is in front; with Explorer's desktop in front its own flyout stays the only one.
#[cfg(windows)]
pub fn nudge(points: i32) { live::nudge(points); }

#[cfg(not(windows))]
pub fn nudge(_: i32) {}

#[cfg(not(windows))]
pub fn start(_: tauri::AppHandle) {}

#[cfg(windows)]
pub fn start(app: tauri::AppHandle) {
    let _ = std::thread::Builder::new().name("aster-volume".into()).spawn(move || live::watch(app));
}

#[cfg(windows)]
mod live {
    use std::ptr::{null, null_mut};
    use std::time::{Duration, Instant};

    use serde::Serialize;
    use tauri::{AppHandle, Emitter};
    use windows::Win32::Media::Audio::Endpoints::IAudioEndpointVolume;
    use windows::Win32::Media::Audio::{eConsole, eRender, IMMDeviceEnumerator, MMDeviceEnumerator};
    use windows::Win32::System::Com::{CoCreateInstance, CoInitializeEx, CoTaskMemFree, CLSCTX_ALL, COINIT_MULTITHREADED};
    use windows_sys::Win32::UI::Input::KeyboardAndMouse::{RegisterHotKey, UnregisterHotKey};
    use std::sync::atomic::{AtomicU32, Ordering};
    use windows_sys::Win32::System::Threading::GetCurrentThreadId;
    use windows_sys::Win32::UI::WindowsAndMessaging::{MsgWaitForMultipleObjects, PeekMessageW, PostThreadMessageW, MSG, PM_NOREMOVE, PM_REMOVE, QS_ALLINPUT, WM_APP, WM_HOTKEY};

    /// The pad's points travel to the thread that owns the audio endpoint as a message.
    const NUDGE: u32 = WM_APP + 0x51;
    static THREAD: AtomicU32 = AtomicU32::new(0);

    pub fn nudge(points: i32) {
        let thread = THREAD.load(Ordering::Relaxed);
        if thread != 0 && points != 0 { unsafe { PostThreadMessageW(thread, NUDGE, points as isize as usize, 0) }; }
    }

    fn moved(volume: &IAudioEndpointVolume, points: i32) {
        let Some(now) = read(volume) else { return };
        let level = (i32::from(now.level) + points).clamp(0, 100) as u8;
        unsafe {
            let _ = volume.SetMasterVolumeLevelScalar(f32::from(level) / 100.0, null());
            if now.muted && points > 0 { let _ = volume.SetMute(false, null()); }
        }
    }

    use super::{own_recent, pill_source, stepped, BURST_QUIET, OWN};

    /// One of Core's own windows is in front (the main window, the Control Center over a game, a sign-in page).
    fn core_in_front() -> bool {
        use windows_sys::Win32::System::Threading::GetCurrentProcessId;
        use windows_sys::Win32::UI::WindowsAndMessaging::{GetForegroundWindow, GetWindowThreadProcessId};
        unsafe {
            let window = GetForegroundWindow();
            if window.is_null() { return false; }
            let mut pid = 0u32;
            GetWindowThreadProcessId(window, &mut pid);
            pid != 0 && pid == GetCurrentProcessId()
        }
    }

    const MUTE: i32 = 0x5A01;
    const DOWN: i32 = 0x5A02;
    const UP: i32 = 0x5A03;
    /// VK_VOLUME_MUTE, VK_VOLUME_DOWN, VK_VOLUME_UP.
    const KEYS: [(i32, u32); 3] = [(MUTE, 0xAD), (DOWN, 0xAE), (UP, 0xAF)];

    #[derive(Clone, Copy, PartialEq, Serialize)]
    struct Level { level: u8, muted: bool }

    struct Output { id: String, volume: IAudioEndpointVolume }

    fn output(devices: &IMMDeviceEnumerator) -> Option<Output> {
        unsafe {
            let device = devices.GetDefaultAudioEndpoint(eRender, eConsole).ok()?;
            let raw = device.GetId().ok()?;
            let id = raw.to_string().unwrap_or_default();
            CoTaskMemFree(Some(raw.0 as _));
            Some(Output { id, volume: device.Activate(CLSCTX_ALL, None).ok()? })
        }
    }

    fn read(volume: &IAudioEndpointVolume) -> Option<Level> {
        unsafe {
            let level = (volume.GetMasterVolumeLevelScalar().ok()? * 100.0).round() as u8;
            Some(Level { level, muted: volume.GetMute().ok()?.as_bool() })
        }
    }

    fn press(volume: &IAudioEndpointVolume, key: i32) {
        let Some(now) = read(volume) else { return };
        unsafe {
            if key == MUTE {
                let _ = volume.SetMute(!now.muted, null());
                return;
            }
            let _ = volume.SetMasterVolumeLevelScalar(f32::from(stepped(now.level, key == UP)) / 100.0, null());
            if now.muted { let _ = volume.SetMute(false, null()); }
        }
    }

    fn keys(take: bool) {
        for (id, key) in KEYS {
            unsafe {
                if !take { UnregisterHotKey(null_mut(), id); }
                else if RegisterHotKey(null_mut(), id, 0, key) == 0 {
                    crate::log::warn(&format!("volume: key {key:#x} is held by another program; its changes are still shown"));
                }
            }
        }
    }

    pub fn watch(app: AppHandle) {
        let _ = unsafe { CoInitializeEx(None, COINIT_MULTITHREADED) };
        let Ok(devices) = (unsafe { CoCreateInstance::<_, IMMDeviceEnumerator>(&MMDeviceEnumerator, None, CLSCTX_ALL) }) else {
            crate::log::warn("volume: the audio devices are unavailable; no volume notice in Gaming Mode");
            return;
        };
        // The queue exists before anybody posts to it.
        let mut message: MSG = unsafe { std::mem::zeroed() };
        unsafe { PeekMessageW(&mut message, null_mut(), 0, 0, PM_NOREMOVE) };
        THREAD.store(unsafe { GetCurrentThreadId() }, Ordering::Relaxed);
        let mut alone = false;
        let mut current: Option<Output> = None;
        let mut resolved = Instant::now();
        let mut last: Option<Level> = None;
        // 2.5.0: the last change shown, logged once the level rests ("[core:volume] 54 (pad) → pill").
        let mut burst: Option<(Instant, Level, &'static str)> = None;
        loop {
            if let Some((at, level, source)) = burst {
                if at.elapsed() >= BURST_QUIET {
                    crate::log::info(&format!("[core:volume] {}{} ({source}) → pill", level.level, if level.muted { " muted" } else { "" }));
                    burst = None;
                }
            }
            // Andrea, 15 Dec: with Explorer's desktop open Windows answers the keys and shows the level itself,
            // whichever mode Aster is in. Aster's keys and notice exist only while Explorer is away.
            let away = crate::shell_mode::is_shell() && !crate::shell_mode::desktop_open();
            if away != alone {
                alone = away;
                (current, last) = (None, None);
                keys(alone);
                crate::log::info(if alone { "volume: Explorer is away, Aster answers the keys and shows the level" }
                    else { "volume: Explorer is open, the keys and the notice are its own" });
            }
            // With Explorer open the thread only waits for the pad's points; otherwise it also reads the level.
            // 2.5.0: also while one of Core's windows is in front, so a change made elsewhere shows under the clock.
            let front = !alone && core_in_front();
            unsafe { MsgWaitForMultipleObjects(0, null(), 0, if alone || front || burst.is_some() { 250 } else { 1000 }, QS_ALLINPUT) };
            let mut pressed = Vec::new();
            let mut points = 0i32;
            while unsafe { PeekMessageW(&mut message, null_mut(), 0, 0, PM_REMOVE) } != 0 {
                if message.message == WM_HOTKEY { pressed.push(message.wParam as i32); }
                if message.message == NUDGE { points = points.saturating_add(message.wParam as isize as i32); }
            }
            let front = !alone && core_in_front();
            if !alone && points == 0 && !front {
                // Not read while nobody shows it: the next read must not count what happened meanwhile as a change.
                last = None;
                continue;
            }
            // Core: Aster 1.2 presses Windows' own volume keys here while Explorer is open, so that Windows shows the level.
            // Core shows its own pill for every nudge, over any program (2.5.0), so the level is set directly and shows once.
            // The default output can change at any moment: followed every two seconds, and at once after an error.
            let moved_output = super::OUTPUT_CHANGED.swap(false, Ordering::AcqRel);
            if current.is_none() || moved_output || resolved.elapsed() >= Duration::from_secs(2) {
                resolved = Instant::now();
                let found = output(&devices);
                if found.as_ref().map(|output| &output.id) != current.as_ref().map(|output| &output.id) { last = None; }
                current = found;
            }
            let Some(out) = current.as_ref() else { continue };
            for key in &pressed { press(&out.volume, *key); }
            if points != 0 { moved(&out.volume, points); }
            let Some(now) = read(&out.volume) else { current = None; continue };
            let own = *OWN.lock().unwrap_or_else(|poison| poison.into_inner());
            let changed = last.is_some_and(|before| before != now) && !own_recent(Instant::now(), own);
            last = Some(now);
            // A key at the end of the scale changes nothing and still shows where the level is.
            // 2.4.0 showed it only with Core as the shell and Explorer away, so a desktop-mode start showed nothing at all.
            if let Some(source) = pill_source(points, !pressed.is_empty(), changed, alone, front) {
                let _ = app.emit_to("main", "aster-volume", now);
                burst = Some((Instant::now(), now, source));
            }
        }
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn the_pill_shows_for_every_nudge_and_key_in_either_mode() {
        // Desktop mode (not alone), Explorer in front: a pad nudge still shows; a change made elsewhere is Windows' to show.
        assert_eq!(pill_source(-2, false, true, false, false), Some("pad"));
        assert_eq!(pill_source(0, false, true, false, false), None);
        // Core in front in desktop mode: a change made elsewhere shows under the clock.
        assert_eq!(pill_source(0, false, true, false, true), Some("change"));
        // Shell mode, Explorer away: Core's own keys and any change.
        assert_eq!(pill_source(0, true, false, true, false), Some("key"));
        assert_eq!(pill_source(0, false, true, true, false), Some("change"));
        assert_eq!(pill_source(0, false, false, true, true), None);
    }

    #[test]
    fn a_key_moves_two_points_and_stays_in_the_scale() {
        assert_eq!(stepped(50, true), 52);
        assert_eq!(stepped(99, true), 100);
        assert_eq!(stepped(100, true), 100);
        assert_eq!(stepped(1, false), 0);
        assert_eq!(stepped(0, false), 0);
    }

    #[test]
    fn only_a_fresh_write_of_aster_hides_the_change() {
        let now = Instant::now();
        assert!(!own_recent(now, None));
        assert!(own_recent(now, Some(now)));
        assert!(!own_recent(now + Duration::from_millis(701), Some(now)));
    }
}
