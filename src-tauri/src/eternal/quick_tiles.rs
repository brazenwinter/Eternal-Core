//! Core 2.3.0 (his 2.2.0 tour: Quick settings "lacking options"; board T22QuickSettings): the settings behind Quick
//! settings' new tiles that Windows keeps for the signed-in user, read and written the way Windows' own Settings does.
//! - Game Mode: `HKCU\Software\Microsoft\GameBar\AutoGameModeEnabled` (missing means on, as in Windows 11).
//! - Auto HDR and variable refresh for windowed games: `HKCU\Software\Microsoft\DirectX\UserGpuPreferences`,
//!   `DirectXUserGlobalSettings`, a `key=value;` list Settings › Display › Graphics writes. Core changes only its own
//!   key in it and keeps every other entry as it was.
//! - Network: whether the PC reaches its router, and how long the router takes to answer (one ping, read-only).
use serde::Serialize;

#[derive(Clone, Debug, Default, Serialize, PartialEq, Eq)]
#[serde(rename_all = "camelCase")]
pub struct QuickExtras {
    pub game_mode: Option<bool>,
    pub auto_hdr: Option<bool>,
    pub variable_refresh: Option<bool>,
}

#[derive(Clone, Debug, Default, Serialize, PartialEq, Eq)]
#[serde(rename_all = "camelCase")]
pub struct NetworkGlance {
    /// The PC has a route out through a router.
    pub online: bool,
    /// The router's answer, in milliseconds.
    pub latency: Option<u32>,
}

/// One entry of `DirectXUserGlobalSettings` (`AutoHDREnable=1;`), None when it isn't there.
pub(crate) fn dx_value(list: &str, key: &str) -> Option<bool> {
    list.split(';').filter_map(|entry| entry.split_once('=')).find(|(name, _)| name.trim().eq_ignore_ascii_case(key))
        .map(|(_, value)| value.trim() == "1")
}

/// The list with `key` set, every other entry kept in its place (added at the end when new).
pub(crate) fn dx_with(list: &str, key: &str, on: bool) -> String {
    let value = if on { "1" } else { "0" };
    let mut found = false;
    let mut entries: Vec<String> = list.split(';').map(str::trim).filter(|entry| !entry.is_empty()).map(|entry| {
        match entry.split_once('=') {
            Some((name, _)) if name.trim().eq_ignore_ascii_case(key) => { found = true; format!("{}={value}", name.trim()) }
            _ => entry.to_owned(),
        }
    }).collect();
    if !found { entries.push(format!("{key}={value}")); }
    entries.iter().map(|entry| format!("{entry};")).collect()
}

const GAME_BAR: &str = "Software\\Microsoft\\GameBar";
const DIRECTX: &str = "Software\\Microsoft\\DirectX\\UserGpuPreferences";
const DX_VALUE: &str = "DirectXUserGlobalSettings";

#[cfg(windows)]
mod native {
    use super::*;
    use winreg::{enums::{HKEY_CURRENT_USER, KEY_READ}, RegKey};

    fn dx_list() -> String {
        RegKey::predef(HKEY_CURRENT_USER).open_subkey_with_flags(DIRECTX, KEY_READ)
            .and_then(|key| key.get_value::<String, _>(DX_VALUE)).unwrap_or_default()
    }

    pub fn extras() -> QuickExtras {
        let game_mode = RegKey::predef(HKEY_CURRENT_USER).open_subkey_with_flags(GAME_BAR, KEY_READ)
            .and_then(|key| key.get_value::<u32, _>("AutoGameModeEnabled")).map(|value| value != 0).unwrap_or(true);
        let list = dx_list();
        QuickExtras {
            game_mode: Some(game_mode),
            auto_hdr: Some(dx_value(&list, "AutoHDREnable").unwrap_or(false)),
            variable_refresh: Some(dx_value(&list, "VRROptimizeEnable").unwrap_or(false)),
        }
    }

    pub fn set_game_mode(on: bool) -> Result<(), String> {
        let (key, _) = RegKey::predef(HKEY_CURRENT_USER).create_subkey(GAME_BAR).map_err(|_| "Windows didn't let Core change Game Mode.".to_owned())?;
        key.set_value("AutoGameModeEnabled", &(on as u32)).map_err(|_| "Windows didn't let Core change Game Mode.".to_owned())
    }

    pub fn set_dx(name: &str, on: bool) -> Result<(), String> {
        let list = dx_list();
        let next = dx_with(&list, name, on);
        let (key, _) = RegKey::predef(HKEY_CURRENT_USER).create_subkey(DIRECTX).map_err(|_| "Windows didn't let Core change the graphics setting.".to_owned())?;
        key.set_value(DX_VALUE, &next).map_err(|_| "Windows didn't let Core change the graphics setting.".to_owned())
    }

    pub fn network() -> NetworkGlance {
        use windows_sys::Win32::NetworkManagement::IpHelper::{GetBestRoute, IcmpCloseHandle, IcmpCreateFile, IcmpSendEcho, ICMP_ECHO_REPLY, MIB_IPFORWARDROW};
        unsafe {
            let mut route: MIB_IPFORWARDROW = std::mem::zeroed();
            // Any address out on the internet: Windows answers which router it would use, without sending anything.
            let outside = u32::from_ne_bytes([1, 1, 1, 1]);
            if GetBestRoute(outside, 0, &mut route) != 0 { return NetworkGlance::default(); }
            let router = route.dwForwardNextHop;
            if router == 0 { return NetworkGlance { online: true, latency: None }; }
            let handle = IcmpCreateFile();
            if handle.is_null() || handle as isize == -1 { return NetworkGlance { online: true, latency: None }; }
            let payload = [0x43u8; 16];
            let mut reply = vec![0u8; std::mem::size_of::<ICMP_ECHO_REPLY>() + payload.len() + 16];
            let answers = IcmpSendEcho(handle, router, payload.as_ptr().cast(), payload.len() as u16, std::ptr::null(),
                reply.as_mut_ptr().cast(), reply.len() as u32, 1000);
            let latency = (answers > 0).then(|| {
                let echo = &*(reply.as_ptr() as *const ICMP_ECHO_REPLY);
                (echo.Status == 0).then_some(echo.RoundTripTime.max(1))
            }).flatten();
            IcmpCloseHandle(handle);
            NetworkGlance { online: true, latency }
        }
    }
}

#[cfg(not(windows))]
mod native {
    use super::*;
    pub fn extras() -> QuickExtras { QuickExtras::default() }
    pub fn set_game_mode(_on: bool) -> Result<(), String> { Err("Only on Windows.".into()) }
    pub fn set_dx(_name: &str, _on: bool) -> Result<(), String> { Err("Only on Windows.".into()) }
    pub fn network() -> NetworkGlance { NetworkGlance::default() }
}

/// Game Mode, Auto HDR and variable refresh as Windows has them now.
#[tauri::command]
pub async fn quick_extras() -> QuickExtras {
    tauri::async_runtime::spawn_blocking(native::extras).await.unwrap_or_default()
}

/// Sets one of them: `game_mode`, `auto_hdr` or `variable_refresh`. Answers them all as they are after.
#[tauri::command]
pub async fn quick_extra_set(name: String, on: bool) -> Result<QuickExtras, String> {
    let label = name.clone();
    let result = tauri::async_runtime::spawn_blocking(move || {
        match name.as_str() {
            "game_mode" => native::set_game_mode(on),
            "auto_hdr" => native::set_dx("AutoHDREnable", on),
            "variable_refresh" => native::set_dx("VRROptimizeEnable", on),
            _ => Err("Core doesn't know that setting.".into()),
        }?;
        Ok::<_, String>(native::extras())
    }).await.map_err(|_| "Core couldn't change it.".to_owned())?;
    match &result {
        Ok(_) => crate::log::info(&format!("[core:quick] {label} turned {}", if on { "on" } else { "off" })),
        Err(reason) => crate::log::warn(&format!("[core:quick] {label}: {reason}")),
    }
    result
}

/// Whether the PC is online, and how fast its router answers.
#[tauri::command]
pub async fn quick_network() -> NetworkGlance {
    tauri::async_runtime::spawn_blocking(native::network).await.unwrap_or_default()
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn reads_the_directx_list() {
        let list = "SwapEffectUpgradeEnable=1;AutoHDREnable=1;VRROptimizeEnable=0;";
        assert_eq!(dx_value(list, "AutoHDREnable"), Some(true));
        assert_eq!(dx_value(list, "VRROptimizeEnable"), Some(false));
        assert_eq!(dx_value(list, "Missing"), None);
        assert_eq!(dx_value("", "AutoHDREnable"), None);
    }

    #[test]
    fn writes_only_its_own_entry() {
        let list = "SwapEffectUpgradeEnable=1;AutoHDREnable=0;";
        assert_eq!(dx_with(list, "AutoHDREnable", true), "SwapEffectUpgradeEnable=1;AutoHDREnable=1;");
        assert_eq!(dx_with(list, "VRROptimizeEnable", true), "SwapEffectUpgradeEnable=1;AutoHDREnable=0;VRROptimizeEnable=1;");
        assert_eq!(dx_with("", "AutoHDREnable", false), "AutoHDREnable=0;");
    }
}
