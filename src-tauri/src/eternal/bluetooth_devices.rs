//! Core 2.3.0 (his 2.2.0 tour: "Bluetooth needs more functionality and not just turning on and off"; board
//! T22QuickSettings): the Bluetooth panel's list of paired devices, each with its kind, whether it's connected and its
//! battery where Windows knows it, and connecting or disconnecting a pair of headphones or a speaker from here.
//!
//! The list reads the paired devices' own nodes (fast; asking Windows' association endpoints waits for a radio inquiry),
//! then each one's connection by its address. The battery is the same property Windows' Settings shows
//! (DEVPKEY_Bluetooth_Battery). Each device's id is the `classic:<address>` / `le:<address>` token Aster's own
//! `devices_bluetooth_unpair` takes, so Forget goes through Aster's unpairing.
//!
//! Connect and Disconnect for audio: Windows has no public call for it. Like ToothTray, Core asks the headset's audio
//! driver for a one-shot reconnect or disconnect (KSPROPSETID_BtAudio on the endpoint's kernel-streaming filter), the
//! same thing Windows' Sound settings do. Best effort: a controller reconnects from its own button. Nothing is unpaired.
use serde::Serialize;

#[derive(Clone, Debug, PartialEq, Eq, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct PairedDevice {
    /// `classic:<address>` or `le:<address>` (12 hex digits): what Forget passes to Aster's unpairing.
    pub id: String,
    pub name: String,
    /// gamepad · headphones · speaker · keyboard · mouse · phone · computer · other
    pub kind: &'static str,
    pub connected: bool,
    /// 0–100, where Windows reports it.
    pub battery: Option<u8>,
    /// Has a sound output or microphone, so Connect and Disconnect work from here.
    pub audio: bool,
}

/// A paired device's own node, `BTHENUM\Dev_<address>\…` or `BTHLE\Dev_<address>\…`: its address, and whether it is
/// Low Energy. Service nodes (`BTHENUM\{uuid}_…`) and the radio itself answer None.
pub(crate) fn node_address(id: &str) -> Option<(u64, bool)> {
    let upper = id.to_ascii_uppercase();
    let (low_energy, rest) = if let Some(rest) = upper.strip_prefix("BTHLE\\DEV_") {
        (true, rest)
    } else {
        (false, upper.strip_prefix("BTHENUM\\DEV_")?)
    };
    let hex = rest.get(..12)?;
    if rest.as_bytes().get(12) != Some(&b'\\') || !hex.bytes().all(|b| b.is_ascii_hexdigit()) {
        return None;
    }
    Some((u64::from_str_radix(hex, 16).ok()?, low_energy))
}

/// The token Aster's unpairing reads (devices.rs `bluetooth_token`).
pub(crate) fn token(address: u64, low_energy: bool) -> String {
    format!("{}:{address:012x}", if low_energy { "le" } else { "classic" })
}

pub(crate) fn token_address(token: &str) -> Option<(u64, bool)> {
    let (low_energy, hex) = if let Some(hex) = token.strip_prefix("le:") { (true, hex) } else { (false, token.strip_prefix("classic:")?) };
    (hex.len() == 12).then(|| u64::from_str_radix(hex, 16).ok()).flatten().map(|address| (address, low_energy))
}

/// A classic device's kind from its class of device (the raw 24-bit value: major class in bits 8–12, minor in 2–7).
pub(crate) fn classic_kind(raw: u32, name: &str) -> &'static str {
    if says_controller(name) { return "gamepad"; }
    let major = (raw >> 8) & 0x1f;
    let minor = (raw >> 2) & 0x3f;
    match major {
        1 => "computer",
        2 => "phone",
        4 => match minor { 5 | 7 => "speaker", _ => "headphones" },
        5 => match (minor & 0x30, minor & 0x0f) {
            (_, 1 | 2) => "gamepad",
            (0x10, _) => "keyboard",
            (0x20, _) => "mouse",
            (0x30, _) => "keyboard",
            _ => "other",
        },
        _ => "other",
    }
}

/// A Low Energy device's kind from its appearance (category, sub-category).
pub(crate) fn le_kind(category: u16, sub: u16, name: &str) -> &'static str {
    if says_controller(name) { return "gamepad"; }
    match (category, sub) {
        (0x0f, 1) => "keyboard",
        (0x0f, 2) => "mouse",
        (0x0f, 3 | 4) => "gamepad",
        (0x01, _) => "phone",
        (0x02, _) => "computer",
        (0x25 | 0x29, _) => "headphones",
        (0x21, _) => "speaker",
        _ => if says_audio(name) { "headphones" } else { "other" },
    }
}

fn says_controller(name: &str) -> bool {
    let name = name.to_ascii_lowercase();
    ["controller", "gamepad", "dualsense", "dualshock", "joy-con", "wii remote", "nintendo rvl", "8bitdo", "pro 3"].iter().any(|word| name.contains(word))
}

fn says_audio(name: &str) -> bool {
    let name = name.to_ascii_lowercase();
    ["buds", "headphone", "headset", "earbud", "airpods", "speaker", "wh-", "wf-"].iter().any(|word| name.contains(word))
}

/// The battery property, read as whatever integer Windows stored, kept to 0–100.
pub(crate) fn battery_of(value: Option<u32>) -> Option<u8> {
    value.filter(|level| *level <= 100).map(|level| level as u8)
}

#[cfg(windows)]
mod native {
    use super::*;
    use std::collections::{HashMap, HashSet};
    use windows::core::{Interface, GUID, HSTRING, IInspectable};
    use windows::Devices::Bluetooth::{BluetoothConnectionStatus, BluetoothDevice, BluetoothLEDevice};
    use windows::Devices::Enumeration::{DeviceInformation, DeviceInformationKind};
    use windows::Foundation::IReference;
    use windows::Win32::Foundation::PROPERTYKEY;
    use windows::Win32::Media::Audio::{eAll, IConnector, IDeviceTopology, IMMDevice, IMMDeviceEnumerator, IPart,
        MMDeviceEnumerator, DEVICE_STATE, DEVICE_STATE_ACTIVE, DEVICE_STATE_DISABLED, DEVICE_STATE_UNPLUGGED};
    use windows::Win32::Media::KernelStreaming::{IKsControl, KSIDENTIFIER, KSIDENTIFIER_0, KSIDENTIFIER_0_0};
    use windows::Win32::System::Com::StructuredStorage::PropVariantClear;
    use windows::Win32::System::Com::{CoCreateInstance, CoInitializeEx, CoTaskMemFree, CoUninitialize, CLSCTX_ALL,
        COINIT_MULTITHREADED, STGM_READ};
    use windows::Win32::System::Variant::VT_CLSID;
    use windows_collections::IIterable;

    const CLASS: &str = "{e0cbf06c-cd8b-4647-bb8a-263b43f0f974}";
    const CONTAINER: &str = "System.Devices.ContainerId";
    /// DEVPKEY_Bluetooth_Battery: what Windows' Settings shows beside a paired device.
    const BATTERY: &str = "{104EA319-6EE2-4701-BD47-8DDBF425BBE5} 2";
    /// PKEY_Device_ContainerId on an audio endpoint: the physical device it belongs to.
    const ENDPOINT_CONTAINER: PROPERTYKEY = PROPERTYKEY { fmtid: GUID::from_u128(0x8c7ed206_3f8a_4827_b3ab_ae9e1faefc6c), pid: 2 };
    /// KSPROPSETID_BtAudio, with its one-shot reconnect (0) and disconnect (1).
    const BT_AUDIO: GUID = GUID::from_u128(0x7fa06c40_b8f6_4c7e_8556_e8c33a12e54d);

    struct Com(bool);
    impl Com {
        fn join() -> Self { Self(unsafe { CoInitializeEx(None, COINIT_MULTITHREADED) }.is_ok()) }
    }
    impl Drop for Com {
        fn drop(&mut self) { if self.0 { unsafe { CoUninitialize() }; } }
    }

    fn properties(names: &[&str]) -> IIterable<HSTRING> {
        IIterable::from(names.iter().map(|name| HSTRING::from(*name)).collect::<Vec<_>>())
    }

    fn property(info: &DeviceInformation, name: &str) -> Option<IInspectable> {
        info.Properties().ok()?.Lookup(&HSTRING::from(name)).ok()
    }

    fn number(value: Option<IInspectable>) -> Option<u32> {
        let value = value?;
        value.cast::<IReference<u8>>().and_then(|v| v.Value()).map(u32::from)
            .or_else(|_| value.cast::<IReference<u32>>().and_then(|v| v.Value()))
            .or_else(|_| value.cast::<IReference<u16>>().and_then(|v| v.Value()).map(u32::from))
            .or_else(|_| value.cast::<IReference<i32>>().and_then(|v| v.Value()).map(|v| v.max(0) as u32))
            .ok()
    }

    fn guid(value: Option<IInspectable>) -> Option<GUID> {
        value?.cast::<IReference<GUID>>().and_then(|v| v.Value()).ok()
    }

    struct Node { name: String, container: Option<GUID>, battery: Option<u8> }

    /// Every paired device's own node, by address (a device that has a classic and a Low Energy node counts once,
    /// classic first).
    fn nodes() -> Vec<((u64, bool), Node)> {
        let found = DeviceInformation::FindAllAsyncWithKindAqsFilterAndAdditionalProperties(
            &HSTRING::from(format!("System.Devices.ClassGuid:=\"{CLASS}\"")), &properties(&[CONTAINER, BATTERY]), DeviceInformationKind::Device)
            .and_then(|operation| operation.join());
        let Ok(found) = found else { return Vec::new() };
        let mut seen = HashSet::new();
        let mut out = Vec::new();
        for info in found {
            let Some(id) = info.Id().ok().map(|id| id.to_string()) else { continue };
            let Some(address) = node_address(&id) else { continue };
            if !seen.insert(address.0) { continue; }
            out.push((address, Node {
                name: info.Name().map(|name| name.to_string()).unwrap_or_default(),
                container: guid(property(&info, CONTAINER)),
                battery: battery_of(number(property(&info, BATTERY))),
            }));
        }
        out
    }

    fn take(text: windows::core::PWSTR) -> Option<String> {
        if text.is_null() { return None; }
        unsafe {
            let value = text.to_string().ok();
            CoTaskMemFree(Some(text.0.cast()));
            value
        }
    }

    fn enumerator() -> windows::core::Result<IMMDeviceEnumerator> {
        unsafe { CoCreateInstance(&MMDeviceEnumerator, None, CLSCTX_ALL) }
    }

    /// Every sound endpoint (playing or not, connected or not), with the device it belongs to.
    fn endpoints(list: &IMMDeviceEnumerator) -> Vec<(GUID, IMMDevice)> {
        unsafe {
            let mask = DEVICE_STATE(DEVICE_STATE_ACTIVE.0 | DEVICE_STATE_DISABLED.0 | DEVICE_STATE_UNPLUGGED.0);
            let Ok(collection) = list.EnumAudioEndpoints(eAll, mask) else { return Vec::new() };
            (0..collection.GetCount().unwrap_or(0)).filter_map(|index| {
                let device = collection.Item(index).ok()?;
                let store = device.OpenPropertyStore(STGM_READ).ok()?;
                let mut value = store.GetValue(&ENDPOINT_CONTAINER).ok()?;
                let container = (value.vt() == VT_CLSID && !value.Anonymous.Anonymous.Anonymous.puuid.is_null())
                    .then(|| *value.Anonymous.Anonymous.Anonymous.puuid);
                let _ = PropVariantClear(&mut value);
                Some((container?, device))
            }).collect()
        }
    }

    /// The kernel-streaming filter behind an endpoint (the headset's audio driver), as a device Core can ask.
    fn filter_of(list: &IMMDeviceEnumerator, endpoint: &IMMDevice) -> Option<(String, IMMDevice)> {
        unsafe {
            let topology: IDeviceTopology = endpoint.Activate(CLSCTX_ALL, None).ok()?;
            let connector: IConnector = topology.GetConnector(0).ok()?;
            let other: IConnector = connector.GetConnectedTo().ok()?;
            let part: IPart = other.cast().ok()?;
            let filter: IDeviceTopology = part.GetTopologyObject().ok()?;
            let id = take(filter.GetDeviceId().ok()?)?;
            let device = list.GetDevice(&HSTRING::from(id.as_str())).ok()?;
            Some((id, device))
        }
    }

    pub fn list() -> Vec<PairedDevice> {
        let _com = Com::join();
        let audio: HashSet<GUID> = enumerator().map(|list| endpoints(&list).into_iter().map(|(container, _)| container).collect()).unwrap_or_default();
        let mut out = Vec::new();
        for ((address, low_energy), node) in nodes() {
            let (connected, kind, name) = if low_energy {
                match BluetoothLEDevice::FromBluetoothAddressAsync(address).and_then(|op| op.join()) {
                    Ok(device) => {
                        let name = device.Name().map(|n| n.to_string()).ok().filter(|n| !n.trim().is_empty()).unwrap_or_else(|| node.name.clone());
                        let appearance = device.Appearance().ok();
                        let category = appearance.as_ref().and_then(|a| a.Category().ok()).unwrap_or(0);
                        let sub = appearance.as_ref().and_then(|a| a.SubCategory().ok()).unwrap_or(0);
                        (device.ConnectionStatus().ok() == Some(BluetoothConnectionStatus::Connected), le_kind(category, sub, &name), name)
                    }
                    Err(_) => (false, le_kind(0, 0, &node.name), node.name.clone()),
                }
            } else {
                match BluetoothDevice::FromBluetoothAddressAsync(address).and_then(|op| op.join()) {
                    Ok(device) => {
                        let name = device.Name().map(|n| n.to_string()).ok().filter(|n| !n.trim().is_empty()).unwrap_or_else(|| node.name.clone());
                        let raw = device.ClassOfDevice().and_then(|class| class.RawValue()).unwrap_or(0);
                        (device.ConnectionStatus().ok() == Some(BluetoothConnectionStatus::Connected), classic_kind(raw, &name), name)
                    }
                    Err(_) => (false, classic_kind(0, &node.name), node.name.clone()),
                }
            };
            if name.trim().is_empty() { continue; }
            let has_audio = node.container.is_some_and(|container| audio.contains(&container));
            out.push(PairedDevice { id: token(address, low_energy), name, kind, connected, battery: node.battery, audio: has_audio });
        }
        out.sort_by(|a, b| b.connected.cmp(&a.connected).then(a.name.to_lowercase().cmp(&b.name.to_lowercase())));
        out
    }

    /// Asks every audio filter of the device for a one-shot reconnect or disconnect.
    pub fn audio(id: &str, connect: bool) -> Result<(), String> {
        let _com = Com::join();
        let Some((address, _)) = token_address(id) else { return Err("Core couldn't find that device.".into()) };
        let container = nodes().into_iter().find(|(at, _)| at.0 == address).and_then(|(_, node)| node.container)
            .ok_or_else(|| "Windows didn't say which sound device that is.".to_owned())?;
        let list = enumerator().map_err(|_| "Windows' sound devices didn't answer.".to_owned())?;
        let mut asked = HashMap::new();
        for (owner, endpoint) in endpoints(&list) {
            if owner != container { continue; }
            if let Some((filter_id, filter)) = filter_of(&list, &endpoint) { asked.entry(filter_id).or_insert(filter); }
        }
        if asked.is_empty() { return Err("That device has no sound driver Core can ask. Use its own button.".into()); }
        let property = KSIDENTIFIER { Anonymous: KSIDENTIFIER_0 { Anonymous: KSIDENTIFIER_0_0 { Set: BT_AUDIO, Id: if connect { 0 } else { 1 }, Flags: 1 } } };
        let mut done = 0;
        for filter in asked.into_values() {
            let control: Result<IKsControl, _> = unsafe { filter.Activate(CLSCTX_ALL, None) };
            let Ok(control) = control else { continue };
            let mut returned = 0u32;
            let result = unsafe { control.KsProperty(&property, std::mem::size_of::<KSIDENTIFIER>() as u32, std::ptr::null_mut(), 0, &mut returned) };
            match result {
                Ok(()) => done += 1,
                // The filter's id names the driver, never anything private; only its error code is logged.
                Err(error) => crate::log::info(&format!("[core:bluetooth] {} refused by one audio filter ({:#010x})",
                    if connect { "connect" } else { "disconnect" }, error.code().0 as u32)),
            }
        }
        if done == 0 { return Err(if connect { "Windows didn't connect it. Is it switched on and near the TV?".into() } else { "Windows didn't disconnect it.".into() }); }
        Ok(())
    }
}

#[cfg(not(windows))]
mod native {
    use super::PairedDevice;
    pub fn list() -> Vec<PairedDevice> { Vec::new() }
    pub fn audio(_id: &str, _connect: bool) -> Result<(), String> { Err("Only on Windows.".into()) }
}

/// The paired devices, connected first.
#[tauri::command]
pub async fn bluetooth_devices() -> Result<Vec<PairedDevice>, String> {
    let list = tauri::async_runtime::spawn_blocking(native::list).await.map_err(|_| "Core couldn't read Bluetooth.".to_owned())?;
    // Core 2.4.0: the tile asks every 5 s while it's open; the log says it only when something changed (his 2.3.0 log
    // had 190 of these lines in an hour).
    let line = summary(&list);
    if changed(&LAST_SUMMARY, &line) { crate::log::info(&line); }
    Ok(list)
}

static LAST_SUMMARY: std::sync::Mutex<String> = std::sync::Mutex::new(String::new());

fn summary(list: &[PairedDevice]) -> String {
    format!("[core:bluetooth] {} paired device(s), {} connected", list.len(), list.iter().filter(|d| d.connected).count())
}

/// True (and remembered) when `line` differs from the last one written.
fn changed(last: &std::sync::Mutex<String>, line: &str) -> bool {
    let mut last = last.lock().unwrap_or_else(|e| e.into_inner());
    if *last == line { return false; }
    line.clone_into(&mut last);
    true
}

/// Connects (or disconnects) a pair of headphones or a speaker, through its audio driver.
#[tauri::command]
pub async fn bluetooth_audio_connect(id: String, connect: bool) -> Result<(), String> {
    let label = if connect { "connect" } else { "disconnect" };
    let result = tauri::async_runtime::spawn_blocking(move || native::audio(&id, connect)).await
        .map_err(|_| "Core couldn't reach Bluetooth.".to_owned())?;
    match &result {
        Ok(()) => crate::log::info(&format!("[core:bluetooth] {label}: asked")),
        Err(reason) => crate::log::warn(&format!("[core:bluetooth] {label}: {reason}")),
    }
    result
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn the_same_count_is_logged_once() {
        let last = std::sync::Mutex::new(String::new());
        assert!(changed(&last, "2 paired, 1 connected"));
        assert!(!changed(&last, "2 paired, 1 connected"));
        assert!(changed(&last, "2 paired, 2 connected"));
    }

    #[test]
    fn device_nodes_give_their_address() {
        assert_eq!(node_address("BTHENUM\\Dev_A0C9A0123456\\7&1234&0&BluetoothDevice_A0C9A0123456"), Some((0xa0c9a0123456, false)));
        assert_eq!(node_address("BTHLE\\Dev_c0ffee123456\\8&99"), Some((0xc0ffee123456, true)));
        assert_eq!(node_address("BTHENUM\\{0000110b-0000-1000-8000-00805f9b34fb}_VID&0001"), None);
        assert_eq!(node_address("USB\\VID_045E"), None);
    }

    #[test]
    fn tokens_go_there_and_back() {
        for (address, le) in [(0xa0c9a0123456u64, false), (0x0000000000ffu64, true)] {
            assert_eq!(token_address(&token(address, le)), Some((address, le)));
        }
        assert_eq!(token(0xa0c9a0123456, false), "classic:a0c9a0123456");
        assert_eq!(token_address("classic:123"), None);
    }

    #[test]
    fn kinds_read_from_the_class() {
        // Major 4 (audio/video), minor 6 (headphones): 0x240418.
        assert_eq!(classic_kind(0x240418, "WH-1000XM5"), "headphones");
        assert_eq!(classic_kind(0x000414, "Speaker"), "speaker");
        // Major 5 (peripheral), minor 0x02 (gamepad).
        assert_eq!(classic_kind(0x000508, "Pad"), "gamepad");
        assert_eq!(classic_kind(0x000540, "K2"), "keyboard");
        assert_eq!(classic_kind(0, "DualSense Wireless Controller"), "gamepad");
        assert_eq!(le_kind(0x0f, 1, "Keychron"), "keyboard");
        assert_eq!(le_kind(0, 0, "Pixel Buds Pro"), "headphones");
        assert_eq!(le_kind(0, 0, "Thing"), "other");
    }

    #[test]
    fn battery_stays_a_percentage() {
        assert_eq!(battery_of(Some(80)), Some(80));
        assert_eq!(battery_of(Some(255)), None);
        assert_eq!(battery_of(None), None);
    }
}
