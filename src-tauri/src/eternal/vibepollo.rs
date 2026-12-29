//! Core 1.4.0 Settings › Streaming: Vibepollo (or another Sunshine-family host: Apollo, Sunshine, Vibeshine) on this PC.
//!
//! Core only ever talks to the host's own local web page, on this PC (https://localhost:<port>, 47990 unless Vonn changes
//! it), with the login Vonn types in Core's Settings, kept in Windows' Credential Manager (vault.rs). The page uses a
//! self-made certificate, so that one local address skips the certificate check; nothing else does. Changes go through
//! the host's own API: its settings, its list of apps, pairing with a PIN shown on the other device, and a restart.
//!
//! What Core may change is listed here (CONFIG_KEYS); anything else the frontend sends is refused. Apps Core adds are
//! only Steam games by their app id and Core itself, never a command line from outside.
//!
//! Stream mode helpers live here too: whether a stream is on (gaming_mode.rs already knows) and muting the TV's
//! output while it is.

use base64::{engine::general_purpose::STANDARD, Engine};
use serde::{Deserialize, Serialize};
use serde_json::{json, Map, Value};
use std::sync::LazyLock;
use std::time::Duration;

static CLIENT: LazyLock<reqwest::Client> = LazyLock::new(|| reqwest::Client::builder()
    .connect_timeout(Duration::from_secs(4))
    .timeout(Duration::from_secs(15))
    .no_proxy()
    // Only ever used for the host's page on this PC (see `base`), which signs itself.
    .danger_accept_invalid_certs(true)
    .user_agent("Core (Eternal)")
    .build().unwrap_or_default());

const NO_LOGIN: &str = "Enter Vibepollo's username and password in Settings › Streaming first";
const UNREACHABLE: &str = "Vibepollo isn't answering on this PC";
const REFUSED: &str = "Vibepollo didn't accept the username or password";
const FAILED: &str = "Vibepollo didn't take the change";

/// The settings Core changes, as Sunshine-family hosts name them in their config.
const CONFIG_KEYS: [&str; 8] = [
    "hevc_mode", "av1_mode", "max_bitrate", "fps", "dd_resolution_option", "dd_hdr_option", "stream_audio", "headless_mode",
];

/// The host's page on this PC. Only localhost, only the port (the default is the host's own, 47990).
fn base(port: Option<u16>) -> String {
    format!("https://localhost:{}", port.filter(|port| *port >= 1024).unwrap_or(47990))
}

fn authorization() -> Result<String, String> {
    let user = super::vault::get("vibepollo-username").ok_or(NO_LOGIN)?;
    let password = super::vault::get("vibepollo-password").ok_or(NO_LOGIN)?;
    Ok(format!("Basic {}", STANDARD.encode(format!("{user}:{password}"))))
}

async fn call(port: Option<u16>, method: reqwest::Method, path: &str, body: Option<Value>) -> Result<Value, String> {
    let mut request = CLIENT.request(method, format!("{}{path}", base(port))).header("Authorization", authorization()?);
    if let Some(body) = body { request = request.json(&body); }
    let response = request.send().await.map_err(|_| UNREACHABLE)?;
    match response.status().as_u16() {
        200..=299 => Ok(response.json::<Value>().await.unwrap_or(Value::Null)),
        401 | 403 => Err(REFUSED.into()),
        _ => Err(FAILED.into()),
    }
}

/// What Settings › Streaming reads: "config", "apps" or "clients" (paired devices).
pub async fn read(port: Option<u16>, what: &str) -> Result<Value, String> {
    let path = match what { "config" => "/api/config", "apps" => "/api/apps", "clients" => "/api/clients/list", _ => return Err("Unknown".into()) };
    call(port, reqwest::Method::GET, path, None).await
}

/// Changes some of the host's settings: the current config, these keys changed, written back whole (the host's page
/// saves its config that way). A key Core doesn't know is refused; an empty value goes back to the host's default.
pub async fn configure(port: Option<u16>, changes: Map<String, Value>) -> Result<(), String> {
    if changes.is_empty() { return Ok(()); }
    if changes.keys().any(|key| !CONFIG_KEYS.contains(&key.as_str())) { return Err("Core can't change that setting".into()); }
    let current = call(port, reqwest::Method::GET, "/api/config", None).await?;
    // Core 3.4.0: a reply that isn't the whole config (cut short, not JSON, a page reached by redirect) changes
    // nothing: writing one key over an empty map would put every other setting back to its default.
    let Some(mut config) = current.as_object().cloned() else { return Err("The streaming host didn't send its settings".into()) };
    if current.get("status").and_then(Value::as_bool) == Some(false) { return Err("The streaming host didn't send its settings".into()); }
    // Fields the page adds about the PC itself aren't part of the saved config.
    for key in ["status", "platform", "version", "restart_supported", "vdisplayStatus"] { config.remove(key); }
    for (key, value) in changes {
        let text = match value { Value::String(text) => text, Value::Number(number) => number.to_string(), Value::Bool(on) => if on { "enabled".into() } else { "disabled".into() }, _ => String::new() };
        if text.len() > 64 || text.chars().any(char::is_control) { return Err("That value doesn't look right".into()); }
        if text.is_empty() { config.remove(&key); } else { config.insert(key, Value::String(text)); }
    }
    call(port, reqwest::Method::POST, "/api/config", Some(Value::Object(config))).await.map(|_| ())
}

#[derive(Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct NewApp {
    pub name: String,
    /// A Steam game, started through Steam.
    pub steam_app_id: Option<u32>,
    /// Core itself, so the whole of Core can be streamed.
    #[serde(default)]
    pub core: bool,
}

/// Adds apps the host doesn't list yet (by name). Never removes or changes an app that's there.
pub async fn add_apps(port: Option<u16>, apps: Vec<NewApp>) -> Result<u32, String> {
    let listed = call(port, reqwest::Method::GET, "/api/apps", None).await?;
    if !listed.get("apps").is_some_and(Value::is_array) { return Err("The streaming host didn't send its app list".into()); }
    let mut names: Vec<String> = listed.get("apps").and_then(Value::as_array).into_iter().flatten()
        .filter_map(|app| app.get("name").and_then(Value::as_str)).map(|name| name.to_lowercase()).collect();
    let core_path = std::env::current_exe().ok().map(|path| path.to_string_lossy().into_owned());
    let mut added = 0;
    for app in apps.into_iter().take(400) {
        let name: String = app.name.chars().filter(|ch| !ch.is_control()).take(100).collect();
        if name.trim().is_empty() || names.contains(&name.to_lowercase()) { continue; }
        let (cmd, detached) = if app.core {
            let Some(path) = &core_path else { continue };
            (format!("\"{path}\""), Vec::new())
        } else if let Some(id) = app.steam_app_id.filter(|id| *id > 0) {
            (String::new(), vec![format!("steam://rungameid/{id}")])
        } else { continue };
        let body = json!({
            "name": name, "output": "", "cmd": cmd, "index": -1, "exclude-global-prep-cmd": false, "elevated": false,
            "auto-detach": true, "wait-all": true, "exit-timeout": 5, "prep-cmd": [], "detached": detached, "image-path": "",
        });
        call(port, reqwest::Method::POST, "/api/apps", Some(body)).await?;
        names.push(name.to_lowercase());
        added += 1;
    }
    Ok(added)
}

/// Pairs a device with the PIN it shows (Moonlight's four digits).
pub async fn pair(port: Option<u16>, pin: &str, name: &str) -> Result<(), String> {
    if pin.len() != 4 || !pin.chars().all(|ch| ch.is_ascii_digit()) { return Err("The PIN is the four digits your device shows".into()); }
    let name: String = name.chars().filter(|ch| ch.is_alphanumeric() || *ch == ' ' || *ch == '-').take(40).collect();
    let answer = call(port, reqwest::Method::POST, "/api/pin", Some(json!({ "pin": pin, "name": if name.trim().is_empty() { "Core".to_owned() } else { name } }))).await?;
    if answer.get("status").and_then(|status| status.as_str().map(|text| text == "true").or(status.as_bool())) == Some(false) {
        return Err("That PIN didn't pair. Try the one on screen now.".into());
    }
    Ok(())
}

/// Restarts the host so new settings take hold (it drops a stream that's on).
pub async fn restart(port: Option<u16>) -> Result<(), String> {
    // The host closes the connection as it restarts: a dropped answer still counts as done.
    match call(port, reqwest::Method::POST, "/api/restart", None).await {
        Ok(_) => Ok(()),
        Err(error) if error == UNREACHABLE || error == FAILED => Ok(()),
        Err(error) => Err(error),
    }
}

// ---- The host's Windows service ----

#[derive(Serialize, Default)]
#[serde(rename_all = "camelCase")]
pub struct HostState {
    /// The host's service name, when one is installed (Vibepollo's first).
    pub service: Option<String>,
    pub running: bool,
    /// A stream is on right now.
    pub streaming: bool,
    /// Vibepollo's login is kept in Credential Manager.
    pub login: bool,
}

const SERVICES: [&str; 4] = ["VibepolloService", "ApolloService", "SunshineService", "VibeshineService"];

#[cfg(windows)]
pub fn state() -> HostState {
    use windows_sys::Win32::System::Services::{CloseServiceHandle, OpenSCManagerW, OpenServiceW, QueryServiceStatus,
        SC_MANAGER_CONNECT, SERVICE_QUERY_STATUS, SERVICE_RUNNING, SERVICE_STATUS};
    let mut found = None;
    let mut running = false;
    unsafe {
        let manager = OpenSCManagerW(std::ptr::null(), std::ptr::null(), SC_MANAGER_CONNECT);
        if !manager.is_null() {
            for name in SERVICES {
                let wide: Vec<u16> = name.encode_utf16().chain(Some(0)).collect();
                let service = OpenServiceW(manager, wide.as_ptr(), SERVICE_QUERY_STATUS);
                if service.is_null() { continue; }
                let mut status = SERVICE_STATUS::default();
                let on = QueryServiceStatus(service, &mut status) != 0 && status.dwCurrentState == SERVICE_RUNNING;
                CloseServiceHandle(service);
                if found.is_none() || on { found = Some(name.to_owned()); running = on; }
                if on { break; }
            }
            CloseServiceHandle(manager);
        }
    }
    HostState {
        service: found,
        running: running || crate::gaming_mode::stream_host_running(),
        streaming: crate::gaming_mode::streaming_session(),
        login: super::vault::get("vibepollo-username").is_some() && super::vault::get("vibepollo-password").is_some(),
    }
}

#[cfg(not(windows))]
pub fn state() -> HostState { HostState::default() }

/// Starts or stops the host's service. Windows decides who may: stopping usually needs an administrator.
#[cfg(windows)]
pub fn set_running(on: bool) -> Result<(), String> {
    use windows_sys::Win32::System::Services::{CloseServiceHandle, ControlService, OpenSCManagerW, OpenServiceW, StartServiceW,
        SC_MANAGER_CONNECT, SERVICE_CONTROL_STOP, SERVICE_QUERY_STATUS, SERVICE_START, SERVICE_STATUS, SERVICE_STOP};
    let name = state().service.ok_or("Vibepollo isn't installed as a service on this PC")?;
    let wide: Vec<u16> = name.encode_utf16().chain(Some(0)).collect();
    unsafe {
        let manager = OpenSCManagerW(std::ptr::null(), std::ptr::null(), SC_MANAGER_CONNECT);
        if manager.is_null() { return Err(UNREACHABLE.into()); }
        let service = OpenServiceW(manager, wide.as_ptr(), SERVICE_QUERY_STATUS | if on { SERVICE_START } else { SERVICE_STOP });
        if service.is_null() {
            CloseServiceHandle(manager);
            return Err(if on { "Windows didn't let Core start Vibepollo" } else { "Windows needs an administrator to stop Vibepollo" }.into());
        }
        let done = if on { StartServiceW(service, 0, std::ptr::null()) != 0 } else {
            let mut status = SERVICE_STATUS::default();
            ControlService(service, SERVICE_CONTROL_STOP, &mut status) != 0
        };
        CloseServiceHandle(service);
        CloseServiceHandle(manager);
        if done { crate::log::info(&format!("[core] {} {name}", if on { "started" } else { "stopped" })); Ok(()) }
        else { Err(if on { "Vibepollo didn't start" } else { "Vibepollo didn't stop" }.into()) }
    }
}

#[cfg(not(windows))]
pub fn set_running(_: bool) -> Result<(), String> { Err("Only on Windows".into()) }

// ---- Stream mode: sound off the TV while a stream is on ----

/// Mutes (or unmutes) these output devices; answers the ones it changed, so only those are put back later.
#[cfg(windows)]
pub fn mute_outputs(ids: &[String], mute: bool) -> Vec<String> {
    use windows::core::PCWSTR;
    use windows::Win32::Media::Audio::{IMMDeviceEnumerator, MMDeviceEnumerator};
    use windows::Win32::Media::Audio::Endpoints::IAudioEndpointVolume;
    use windows::Win32::System::Com::{CoCreateInstance, CoInitializeEx, CoUninitialize, CLSCTX_ALL, COINIT_MULTITHREADED};
    let joined = unsafe { CoInitializeEx(None, COINIT_MULTITHREADED) }.is_ok();
    let mut changed = Vec::new();
    // Core 3.4.0 (N0535): unmuting also reports an output that is already unmuted, so the caller can forget it; an output
    // that's missing (the TV off) or refused isn't reported and is tried again later. Muting reports only what it changed.
    let mut done = Vec::new();
    unsafe {
        let list: Result<IMMDeviceEnumerator, _> = CoCreateInstance(&MMDeviceEnumerator, None, CLSCTX_ALL);
        if let Ok(list) = list {
            for id in ids.iter().take(16) {
                let wide: Vec<u16> = id.encode_utf16().chain(Some(0)).collect();
                let Ok(device) = list.GetDevice(PCWSTR(wide.as_ptr())) else { continue };
                let volume: Result<IAudioEndpointVolume, _> = device.Activate(CLSCTX_ALL, None);
                let Ok(volume) = volume else { continue };
                let Ok(was) = volume.GetMute().map(|value| value.as_bool()) else { continue };
                if was != mute && volume.SetMute(mute, std::ptr::null()).is_ok() { changed.push(id.clone()); done.push(id.clone()); }
                else if was == mute && !mute { done.push(id.clone()); }
            }
        }
    }
    if joined { unsafe { CoUninitialize() }; }
    if !changed.is_empty() { crate::log::info(&format!("[core] stream mode {} {} output(s)", if mute { "muted" } else { "unmuted" }, changed.len())); }
    if !mute && done.len() < ids.len().min(16) { crate::log::warn(&format!("[core] stream mode: {} output(s) not unmuted yet, tried again later", ids.len().min(16) - done.len())); }
    if mute { changed } else { done }
}

#[cfg(not(windows))]
pub fn mute_outputs(_: &[String], _: bool) -> Vec<String> { Vec::new() }
