//! Core 2.4.0: every sign-in and store window keeps its own browser storage.
//!
//! Until 2.3.0 Steam's sign-in, the Steam store window, Epic, Amazon, GOG, the artwork accounts, Microsoft (Xbox)
//! and Forge's Nexus Mods window all ran in the main window's WebView2 profile. Signing out of Steam cleared that
//! whole profile (WebView2's ClearBrowsingDataAll covers every site in it), which took Core's own page storage
//! with it: "Setup is finished", the music source, Activities' seen marks. After the next restart Core opened
//! first-run Setup (22 Dec tour, "My core reset itself").
//!
//! Now each service has a profile of its own under `WebView\`, and signing out clears only that one. The main
//! profile is left to Core's own page and the overlay windows that draw it (notices, PiP, the keyboard...), which
//! must share its storage. A source test (src/eternal/system/webProfiles.test.mjs) fails if a sign-in or store
//! window goes back to the main profile, or if anything clears it.

use std::path::PathBuf;
use tauri::{AppHandle, Manager, Url, WebviewUrl, WebviewWindowBuilder};

/// Steam's web sign-in, its hidden reads (library, achievements, the download pass) and the Steam store window:
/// one profile, because the store window and the reads use the sign-in's session.
pub const STEAM: &str = "core-steam-web";
/// Epic's sign-in and its provider pop-ups (WebView2 hosts a pop-up only in its opener's profile).
pub const EPIC: &str = "core-epic-web";
pub const AMAZON: &str = "core-amazon-web";
pub const GOG: &str = "core-gog-web";
/// Microsoft's sign-in for Xbox.
pub const XBOX: &str = "core-xbox-web";
/// Core 3.3.0: Ubisoft's sign-in for direct installs (ubisoft_direct/signin.rs, itself InPrivate).
pub const UBISOFT: &str = "core-ubisoft-web";
/// The artwork accounts panel (SteamGridDB and the like).
pub const ARTWORK: &str = "core-artwork-web";
/// Forge's Nexus Mods window.
pub const NEXUS: &str = "core-nexus-web";
/// Core 3.4.0: shops and key sites opened from Buy inside Core (shop_window.rs).
pub const SHOPS: &str = "core-shops-web";

/// The folder of a service's own profile.
pub fn profile(name: &str) -> PathBuf {
    debug_assert!(name != crate::paths::MAIN_WEBVIEW, "a sign-in never uses the main window's profile");
    crate::paths::get().webview(name)
}

/// The log line for a sign-out. Never more than the service's name: no account, no address.
pub fn sign_out_line(service: &str) -> String {
    format!("[core:account] signed out of {service}; cleared its own storage only")
}

/// Clears a service's own profile after its sign-out (cookies, cache, site storage), never the main window's.
/// Any window still open on that profile is closed first, so nothing writes the session back.
/// Core 3.4.0: clears the whole profile and waits (up to 20 s) for WebView2 to report it done.
#[cfg(windows)]
fn clear_and_wait(window: &tauri::WebviewWindow) -> bool {
    use webview2_com::ClearBrowsingDataCompletedHandler;
    use webview2_com::Microsoft::Web::WebView2::Win32::{ICoreWebView2Profile2, ICoreWebView2_13};
    use windows::core::Interface;
    let (sender, done) = std::sync::mpsc::channel::<bool>();
    let asked = window.with_webview(move |view| unsafe {
        let profile = view.controller().CoreWebView2()
            .and_then(|core| core.cast::<ICoreWebView2_13>())
            .and_then(|core| core.Profile())
            .and_then(|profile| profile.cast::<ICoreWebView2Profile2>());
        let Ok(profile) = profile else { let _ = sender.send(false); return };
        let answer = sender.clone();
        let handler = ClearBrowsingDataCompletedHandler::create(Box::new(move |result| {
            let _ = answer.send(result.is_ok());
            Ok(())
        }));
        if profile.ClearBrowsingDataAll(&handler).is_err() { let _ = sender.send(false); }
    });
    asked.is_ok() && done.recv_timeout(std::time::Duration::from_secs(20)).unwrap_or(false)
}

#[cfg(not(windows))]
fn clear_and_wait(window: &tauri::WebviewWindow) -> bool { window.clear_all_browsing_data().is_ok() }

pub async fn clear_after_sign_out(app: &AppHandle, service: &str, name: &str, open_labels: &[&str]) {
    for label in open_labels {
        if let Some(window) = app.get_webview_window(label) { let _ = window.destroy(); }
    }
    let label = format!("core-signout-{name}");
    if let Some(stale) = app.get_webview_window(&label) { let _ = stale.destroy(); }
    let Ok(blank) = Url::parse("about:blank") else { return };
    let mut builder = WebviewWindowBuilder::new(app, &label, WebviewUrl::External(blank))
        .data_directory(profile(name)).visible(false).focused(false).skip_taskbar(true);
    if let Some(args) = app.config().app.windows.first().and_then(|w| w.additional_browser_args.as_ref()) {
        builder = builder.additional_browser_args(args);
    }
    match builder.build() {
        Ok(window) => {
            // Core 3.4.0: WebView2 clears in the background; the window stays open until it says it's done.
            let cleared = tauri::async_runtime::spawn_blocking(move || {
                let result = clear_and_wait(&window);
                let _ = window.close();
                result
            }).await.unwrap_or(false);
            if cleared {
                crate::log::info(&sign_out_line(service));
            } else {
                crate::log::warn(&format!("[core:account] signed out of {service}; its own storage couldn't be cleared (Core's own was left alone)"));
            }
        }
        Err(_) => crate::log::warn(&format!("[core:account] signed out of {service}; its storage window didn't open (Core's own was left alone)")),
    }
}

/// Core 3.3.0: a hidden, blank window on a service's own profile, for what has to be written there (Steam's QR sign-in puts
/// its web session's cookies in it, aurelia_steam.rs). The caller closes it.
pub fn blank_window(app: &AppHandle, name: &str) -> Option<tauri::WebviewWindow> {
    let label = format!("core-profile-{name}");
    if let Some(stale) = app.get_webview_window(&label) { let _ = stale.destroy(); }
    let mut builder = WebviewWindowBuilder::new(app, &label, WebviewUrl::External(Url::parse("about:blank").ok()?))
        .data_directory(profile(name)).visible(false).focused(false).skip_taskbar(true);
    if let Some(args) = crate::login_window::browser_args(app) { builder = builder.additional_browser_args(args); }
    builder.build().map_err(|_| crate::log::warn("[core:account] the storage window didn't open")).ok()
}

/// The service and profile behind a store's sign-out in Settings › Accounts (external_stores.rs).
pub fn store_profile(provider: &str) -> Option<(&'static str, &'static str)> {
    match provider {
        "epic" => Some(("Epic Games", EPIC)),
        "gog" => Some(("GOG", GOG)),
        "amazon" => Some(("Amazon Games", AMAZON)),
        _ => None,
    }
}

/// After a store's sign-out: clear that store's own profile (its sign-in pages run InPrivate, so this is mostly
/// belt and braces) and log it. Stores without a sign-in window of Core's have nothing to clear.
pub async fn after_store_sign_out(app: &AppHandle, provider: &str) {
    if let Some((service, name)) = store_profile(provider) {
        clear_after_sign_out(app, service, name, &[]).await;
    }
}

/// Once, at the first start with Steam's own profile (before_load): if he was signed in to Steam in Core, that session
/// stayed in the main profile, so Steam's pages ask for one more sign-in. Activities says so, once.
pub fn note_steam_moved(data: &std::path::Path) {
    let steam = profile(STEAM);
    if steam.exists() { return; }
    let signed_in = std::fs::read(data.join("user.json")).ok()
        .and_then(|bytes| serde_json::from_slice::<serde_json::Value>(&bytes).ok())
        .and_then(|user| user.pointer("/accounts/steamSignedIn").and_then(serde_json::Value::as_bool))
        .unwrap_or(false);
    // Made now, so the note comes once even if he never opens Steam's pages.
    if std::fs::create_dir_all(&steam).is_err() { return; }
    if signed_in {
        crate::log::info("[core:account] Steam's sign-in has its own storage now; asking for one more sign-in");
        super::backup::note("Steam's sign-in has storage of its own now, so signing out never touches Core's again. Sign in to Steam once more in Settings › Accounts.".into());
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn every_service_has_a_profile_of_its_own() {
        let names = [STEAM, EPIC, AMAZON, GOG, XBOX, UBISOFT, ARTWORK, NEXUS];
        for (i, a) in names.iter().enumerate() {
            assert_ne!(*a, crate::paths::MAIN_WEBVIEW);
            assert!(!crate::paths::ROAMING_WEBVIEWS.contains(a));
            for b in &names[i + 1..] { assert_ne!(a, b); }
        }
    }

    #[test]
    fn the_sign_out_line_names_only_the_service() {
        assert_eq!(sign_out_line("Steam"), "[core:account] signed out of Steam; cleared its own storage only");
    }
}
