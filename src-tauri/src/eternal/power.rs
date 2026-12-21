//! Sleep, for the Control Center's power button (Core 1.3.0: a press sleeps, holding powers off). Core 2.1.0: the game
//! in front is suspended first (resume.rs), so it waits in Quick Resume after waking.

/// Puts Windows to sleep (never hibernation). On a PC without S3 sleep (Modern Standby), where
/// SetSuspendState refuses, turning the screens off is what puts it into standby.
#[cfg(windows)]
pub fn sleep() -> Result<(), String> {
    use windows_sys::Win32::System::Power::SetSuspendState;
    use windows_sys::Win32::UI::WindowsAndMessaging::{SendMessageTimeoutW, HWND_BROADCAST, SC_MONITORPOWER, SMTO_ABORTIFHUNG, WM_SYSCOMMAND};
    // Core 2.1.0: the game in front is suspended first (kept in RAM) and waits in Quick Resume after waking.
    crate::eternal::resume::before_sleep();
    if unsafe { SetSuspendState(false, false, false) } { return Ok(()); }
    let mut result = 0usize;
    let sent = unsafe {
        SendMessageTimeoutW(HWND_BROADCAST, WM_SYSCOMMAND, SC_MONITORPOWER as usize, 2, SMTO_ABORTIFHUNG, 2000, &mut result)
    };
    if sent == 0 { Err("Could not put the PC to sleep".into()) } else { Ok(()) }
}

#[cfg(not(windows))]
pub fn sleep() -> Result<(), String> { Err("Sleep needs Windows".into()) }
