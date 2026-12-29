//! Core 3.4.0 (board M34Steady, "A channel that doesn't fit 120 Hz"): the TV's 120 Hz already fits 60 and 30 frames a second,
//! so only a channel at 50 (or 25) needs a switch. Core moves the TV to 100 Hz for it (50 when 100 isn't offered, or leaves it
//! alone), for this session only, and back to Windows' own mode when the channel stops. The same Windows calls the black
//! frames switch makes (picture.rs), on the screen Core is on (screen_choice.rs).

/// The refresh a channel at `fps` wants, if it doesn't already fit 120: 100 (or 50) for 50 and 25 frames a second.
pub fn wanted(fps: f64) -> Option<[u32; 2]> {
    let fits = |target: f64| (fps - target).abs() <= 0.6;
    (fits(50.0) || fits(25.0)).then_some([100, 50])
}

/// Switches the TV for a channel at `fps`. Returns the refresh it now runs at, or None when nothing changed.
pub fn match_channel(fps: f64) -> Option<u32> {
    let Some(choices) = wanted(fps) else { return None };
    #[cfg(windows)]
    {
        let done = native::switch(&choices);
        match done {
            Some(hz) => crate::log::info(&format!("[core:livetv] TV at {hz} Hz for a channel at {fps:.0} frames a second")),
            None => crate::log::info(&format!("[core:livetv] the TV offers neither {} nor {} Hz at this size; left as it is", choices[0], choices[1])),
        }
        done
    }
    #[cfg(not(windows))]
    { let _ = choices; None }
}

/// Back to Windows' own mode, if a channel changed it.
pub fn restore() {
    #[cfg(windows)]
    if native::restore() { crate::log::info("[core:livetv] TV back to its own refresh rate"); }
}

#[cfg(windows)]
mod native {
    use std::mem::size_of;
    use std::ptr::{null, null_mut};
    use std::sync::atomic::{AtomicBool, Ordering};
    use windows_sys::Win32::Graphics::Gdi::{
        ChangeDisplaySettingsExW, EnumDisplaySettingsW, CDS_FULLSCREEN, CDS_TEST, DEVMODEW, DISP_CHANGE_SUCCESSFUL,
        DM_BITSPERPEL, DM_DISPLAYFLAGS, DM_DISPLAYFREQUENCY, DM_PELSHEIGHT, DM_PELSWIDTH, ENUM_CURRENT_SETTINGS,
    };

    static SWITCHED: AtomicBool = AtomicBool::new(false);
    static CHANGED: std::sync::Mutex<Option<Vec<u16>>> = std::sync::Mutex::new(None);

    type Device = Option<Vec<u16>>;
    fn name(device: &Device) -> *const u16 { device.as_ref().map_or(null(), |name| name.as_ptr()) }

    fn read(device: &Device, index: u32) -> Option<DEVMODEW> {
        let mut data = DEVMODEW { dmSize: size_of::<DEVMODEW>() as u16, ..DEVMODEW::default() };
        (unsafe { EnumDisplaySettingsW(name(device), index, &mut data) } != 0).then_some(data)
    }

    /// The first of `choices` the screen offers at its current size, switched to for this session.
    pub fn switch(choices: &[u32]) -> Option<u32> {
        let device = crate::eternal::screen_choice::chosen_device();
        let current = read(&device, ENUM_CURRENT_SETTINGS)?;
        if choices.contains(&current.dmDisplayFrequency) { return Some(current.dmDisplayFrequency); }
        let modes: Vec<DEVMODEW> = (0..4096).map_while(|index| read(&device, index)).filter(|mode| {
            mode.dmPelsWidth == current.dmPelsWidth && mode.dmPelsHeight == current.dmPelsHeight
                && mode.dmBitsPerPel == current.dmBitsPerPel
                && unsafe { mode.Anonymous2.dmDisplayFlags == current.Anonymous2.dmDisplayFlags }
        }).collect();
        for hz in choices {
            let Some(mut mode) = modes.iter().find(|mode| mode.dmDisplayFrequency == *hz).copied() else { continue };
            mode.dmFields &= DM_BITSPERPEL | DM_DISPLAYFLAGS | DM_DISPLAYFREQUENCY | DM_PELSHEIGHT | DM_PELSWIDTH;
            mode.dmDriverExtra = 0;
            let apply = |flags| unsafe { ChangeDisplaySettingsExW(name(&device), &mode, null_mut(), flags, null()) == DISP_CHANGE_SUCCESSFUL };
            if !apply(CDS_TEST) || !apply(CDS_FULLSCREEN) { continue; }
            *CHANGED.lock().unwrap_or_else(|error| error.into_inner()) = device;
            SWITCHED.store(true, Ordering::SeqCst);
            return Some(*hz);
        }
        None
    }

    pub fn restore() -> bool {
        if !SWITCHED.swap(false, Ordering::SeqCst) { return false; }
        let device = CHANGED.lock().unwrap_or_else(|error| error.into_inner()).take();
        unsafe { ChangeDisplaySettingsExW(name(&device), null(), null_mut(), 0, null()) == DISP_CHANGE_SUCCESSFUL }
    }
}

#[cfg(test)]
mod tests {
    #[test]
    fn only_fifty_and_twenty_five_need_a_switch() {
        assert_eq!(super::wanted(50.0), Some([100, 50]));
        assert_eq!(super::wanted(25.0), Some([100, 50]));
        assert_eq!(super::wanted(49.8), Some([100, 50]));
        assert_eq!(super::wanted(59.94), None);
        assert_eq!(super::wanted(30.0), None);
        assert_eq!(super::wanted(23.976), None);
    }
}
