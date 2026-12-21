//! Core 2.0.0 (Eternal): the Windows desktop from Core, and Core back on top (the `show_desktop` /
//! `restore_core` MCP tools and the Tools widget's two rows, src/eternal/desktop.tsx).
//!
//! Two states, two paths — the same ones the rest of Aster uses:
//!
//! - **Gaming Mode** (`gaming_mode::active()`): Aster is this session's shell. `gaming_mode::switch(app,
//!   ModeRequest::ReleaseDesktop)` is what the shell recovery hotkey runs (`request_native_desktop` only
//!   spawns it in the background; here we wait for its answer): `shell_mode::open_desktop()` brings
//!   Windows' shell back, `apply(app, false)` drops Gaming Mode's session (taskbars, borderless frames,
//!   the guide key), and the main window is minimised.
//! - **Desktop Mode** (`gaming_mode::active()` false): the Windows desktop is already open. Showing it
//!   means getting Core out of the way: a normal Desktop Mode start keeps Aster on screen, so
//!   `ModeRequest::Desktop` would leave us in front. We minimise the main window directly
//!   (`shell_mode::open_desktop()` first when Windows' shell is not there yet — Aster registered as the
//!   shell and started in Desktop Mode).
//!
//! Back the other way:
//! - `restore_core` un-minimises, shows and focuses the main window (plain winit calls). In Gaming Mode
//!   `switch(app, ModeRequest::Gaming)` does it through Aster's own path (fullscreen, waits for the
//!   foreground, takes the desktop back as the shell), so it runs on a blocking worker. On non-Windows
//!   the Gaming Mode branch is compiled out and the plain window actions do the work.
//!
//! Both change what is on screen, so both MCP tools are in `WRITE_TOOLS` (mcp_tools.rs).

use tauri::{AppHandle, Manager};

/// Whether Gaming Mode is active right now.
pub fn active() -> bool { crate::gaming_mode::active() }

/// Whether the Windows desktop's shell is open in this session (`shell_mode::desktop_open`).
/// Elsewhere there is no shell to ask, so it counts as open.
pub fn desktop_open() -> bool {
    #[cfg(windows)]
    { crate::shell_mode::desktop_open() }
    #[cfg(not(windows))]
    true
}

fn main_window(app: &AppHandle) -> Result<tauri::Window, String> {
    app.get_window("main").ok_or_else(|| "Core's window is unavailable".to_owned())
}

/// Whether Core's window is the one Windows reports in front.
fn in_front(window: &tauri::Window) -> bool {
    #[cfg(windows)]
    {
        use windows_sys::Win32::UI::WindowsAndMessaging::GetForegroundWindow;
        match window.hwnd() {
            Ok(handle) => unsafe { GetForegroundWindow() == handle.0 },
            Err(_) => false,
        }
    }
    #[cfg(not(windows))]
    { let _ = window; false }
}

/// Puts the Windows desktop in front. Gaming Mode: releases the screen through Aster's own switch
/// (Explorer comes back, Core minimises). Desktop Mode: brings Windows' shell back if it is not there and
/// minimises Core. Returns whether anything changed.
pub fn show(app: &AppHandle) -> Result<bool, String> {
    #[cfg(windows)]
    if active() {
        // Takes the mode lock and waits for the desktop: the caller runs this on a blocking worker.
        crate::gaming_mode::switch(app, crate::gaming_mode::ModeRequest::ReleaseDesktop)?;
        return Ok(true);
    }
    let window = main_window(app)?;
    if !desktop_open() {
        #[cfg(windows)]
        crate::shell_mode::open_desktop()?;
    }
    if window.is_minimized().map_err(|error| error.to_string())? { return Ok(false); }
    window.minimize().map_err(|error| error.to_string())?;
    Ok(true)
}

/// Brings Core back in front of the desktop or the game. Gaming Mode takes the screen again through
/// Aster's switch (fullscreen, shell takeover); otherwise shows, un-minimises and focuses the main window.
/// Returns whether anything changed.
pub fn restore(app: &AppHandle) -> Result<bool, String> {
    #[cfg(windows)]
    if active() {
        let window = main_window(app)?;
        let minimized = window.is_minimized().map_err(|error| error.to_string())?;
        let visible = window.is_visible().map_err(|error| error.to_string())?;
        if !minimized && visible && in_front(&window) { return Ok(false); }
        crate::gaming_mode::switch(app, crate::gaming_mode::ModeRequest::Gaming)?;
        return Ok(true);
    }
    let window = main_window(app)?;
    let minimized = window.is_minimized().map_err(|error| error.to_string())?;
    let visible = window.is_visible().map_err(|error| error.to_string())?;
    if !minimized && visible && in_front(&window) { return Ok(false); }
    window.unminimize().map_err(|error| error.to_string())?;
    window.show().map_err(|error| error.to_string())?;
    window.set_focus().map_err(|error| error.to_string())?;
    Ok(true)
}
