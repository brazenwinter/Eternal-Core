//! Core 1.4.0: Gaming Mode stays on (review, Settings: "Gaming Mode still not the default").
//!
//! Gaming Mode is the line Windows reads at sign-in (HKCU Winlogon `Shell`, shell_mode.rs). Aster's uninstaller,
//! like Core's before 1.4.0, removed any line naming aster.exe, Core's included, and nothing put it back: the
//! switch in Settings then read off while Vonn had chosen it. On every start, once Core is up, if Gaming Mode
//! should be on (Aster's own `gamingModeDefault`, set by the switch) and the line is missing, Core puts it back
//! and says why in its log. A shell another program set is left alone (shell_mode refuses to replace it).

use std::time::Duration;
use tauri::{AppHandle, Manager};

fn wanted(app: &AppHandle) -> Option<bool> {
    let state = app.try_state::<crate::store::AppState>()?;
    let user = state.user.lock().ok()?;
    user.settings.aster.as_ref()?.get("gamingModeDefault")?.as_bool()
}

/// Checks once, about 20 seconds after start (settings are loaded and the start is over by then).
pub fn keep(app: &AppHandle) {
    let app = app.clone();
    std::thread::Builder::new().name("core-gaming-mode".into()).spawn(move || {
        std::thread::sleep(Duration::from_secs(20));
        if wanted(&app) != Some(true) { return; }
        match crate::shell_mode::shell_mode_status() {
            Ok(true) => {}
            Ok(false) => {
                crate::log::warn("[core] gaming mode: switched on, but Windows sign-in no longer starts Core (an uninstaller or another program removed the line); putting it back");
                match crate::shell_mode::shell_mode_set_now(true) {
                    Ok(true) => crate::log::info("[core] gaming mode: Windows sign-in starts Core again"),
                    Ok(false) => crate::log::warn("[core] gaming mode: the line didn't stay"),
                    Err(error) => crate::log::warn(&format!("[core] gaming mode: not put back: {error}")),
                }
            }
            Err(error) => crate::log::warn(&format!("[core] gaming mode: couldn't read the sign-in line: {error}")),
        }
    }).ok();
}
