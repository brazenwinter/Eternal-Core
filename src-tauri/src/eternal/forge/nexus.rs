//! A free Nexus Mods account's download (spec, "Installing a mod", step 2): the mod's Nexus page opens in Core's
//! own web window, where the player presses the page's mod-manager download button; Core catches the nxm link the
//! page opens. The link is caught in the window itself, so nothing outside Core is involved; Core also registers
//! itself as the nxm handler for the signed-in Windows user, but only when no other program has that job.

use tauri::{AppHandle, Manager, Url, WebviewUrl, WebviewWindowBuilder};

const LABEL: &str = "core-forge-nexus";

fn log(text: &str) { crate::log::info(&format!("[core] forge: nexus window: {text}")); }

/// Where the window may go: Nexus Mods' own sites over https (its sign-in included).
fn allowed(url: &Url) -> bool {
    url.scheme() == "https" && url.host_str().is_some_and(|host| host == "nexusmods.com" || host.ends_with(".nexusmods.com")
        || host.ends_with(".nexus-cdn.com") || host == "challenges.cloudflare.com" || host.ends_with(".google.com") || host.ends_with(".gstatic.com"))
        || url.scheme() == "about"
}

pub fn open(app: &AppHandle, page: &str) -> Result<(), String> {
    let url = Url::parse(page).map_err(|_| "That page address doesn't look right")?;
    if !allowed(&url) { return Err("Forge only opens Nexus Mods' own pages here".into()); }
    if let Some(window) = app.get_webview_window(LABEL) {
        if window.navigate(url.clone()).is_ok() { let _ = window.set_focus(); return Ok(()); }
        let _ = window.destroy();
    }
    let builder = WebviewWindowBuilder::new(app, LABEL, WebviewUrl::External(url))
        .data_directory(crate::eternal::web_profiles::profile(crate::eternal::web_profiles::NEXUS));
    let handle = app.clone();
    let window = crate::login_window::configure(app, builder)
        .title("Nexus Mods · Core")
        .on_navigation(move |next| {
            if next.scheme() == "nxm" {
                let link = next.to_string();
                match super::jobs::nxm(&link) {
                    Ok(()) => {
                        log("caught a download link");
                        if let Some(window) = handle.get_webview_window(LABEL) { let _ = window.close(); }
                    }
                    Err(error) => crate::log::warn(&format!("[core] forge: nexus link not used: {error}")),
                }
                return false;
            }
            allowed(next)
        })
        .build()
        .map_err(|error| format!("WebView2 couldn't make the window: {error}"))?;
    crate::login_window::track(&window);
    let _ = window.set_focus();
    register_handler();
    log("opened");
    Ok(())
}

/// Core as the nxm handler for this Windows user, only when nothing else holds it (Vortex or Mod Organizer keep theirs).
#[cfg(windows)]
pub fn register_handler() {
    use winreg::{enums::HKEY_CURRENT_USER, RegKey};
    let classes = RegKey::predef(HKEY_CURRENT_USER).open_subkey("Software\\Classes").ok();
    let existing: Option<String> = classes.as_ref().and_then(|key| key.open_subkey("nxm\\shell\\open\\command").ok()).and_then(|key| key.get_value("").ok());
    let Ok(exe) = std::env::current_exe() else { return };
    let command = format!("\"{}\" \"%1\"", exe.display());
    match existing {
        Some(current) if current == command => {}
        Some(_) => log("another program handles nxm links; Core leaves it and catches links in its own window"),
        None => {
            let Ok((nxm, _)) = RegKey::predef(HKEY_CURRENT_USER).create_subkey("Software\\Classes\\nxm") else { return };
            let _ = nxm.set_value("", &"URL:NXM Protocol");
            let _ = nxm.set_value("URL Protocol", &"");
            if let Ok((open, _)) = nxm.create_subkey("shell\\open\\command") { let _ = open.set_value("", &command); }
            let _ = super::store::change(|db| { db.nxm_registered = true; Ok(()) });
            log("registered Core for nxm links");
        }
    }
}
#[cfg(not(windows))]
pub fn register_handler() {}

/// A second start of Core with an nxm link (the system handler): hands it to the waiting download. Called from the
/// single-instance hook in lib.rs (one `Core:` line). True when it was an nxm link.
pub fn from_args(args: &[String]) -> bool {
    let Some(link) = args.iter().find(|arg| arg.to_lowercase().starts_with("nxm://")) else { return false };
    if let Err(error) = super::jobs::nxm(link) { crate::log::warn(&format!("[core] forge: nexus link not used: {error}")); }
    true
}
