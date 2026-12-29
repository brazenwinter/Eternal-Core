//! Steam Controller. Core 2.4.0: Core reads it itself through SDL 3.4's own drivers (guide.rs), with Steam open or closed,
//! so it no longer depends on Steam Input or starts Steam for it. What stays here: whether one is plugged in or paired (a
//! Raw Input scan by Valve's ids), whether SDL has it open, and its name and connection for the controller list.
//! Which ids are a Steam Controller comes from the one shared list (eternal::pads, src/eternal/pads/kinds.json).

#[cfg(any(windows, test))]
fn is_steam_controller(vendor: u32, product: u32) -> bool {
    u16::try_from(vendor).ok().zip(u16::try_from(product).ok()).is_some_and(|(v, p)| crate::eternal::pads::is_steam_controller(v, p))
}

/// Core 1.4.0, for the controller list (devices.rs): a Valve controller by its HID ids.
#[cfg(any(windows, test))]
pub(crate) fn is_valve_controller(vendor: u16, product: u16) -> bool { crate::eternal::pads::is_steam_controller(vendor, product) }

/// Its name in the list: Valve calls both generations "Steam Controller" (Core 2.4.0: the board's name too).
#[cfg(any(windows, test))]
pub(crate) fn name(_product: u16) -> &'static str { "Steam Controller" }

/// How it's connected, as the list says it: its wireless puck or dongle, Bluetooth, or a cable.
#[cfg(any(windows, test))]
pub(crate) fn connection(product: u16, bluetooth: bool) -> &'static str {
    if bluetooth || matches!(product, 0x1303 | 0x1106) { "bluetooth" } else if matches!(product, 0x1304 | 0x1305 | 0x1142) { "wireless" } else { "wired" }
}

/// Whether a Steam Controller is plugged in or paired (its HID interface is present).
#[cfg(windows)]
pub fn present() -> bool {
    use windows_sys::Win32::UI::Input::{GetRawInputDeviceInfoW, GetRawInputDeviceList, RAWINPUTDEVICELIST, RIDI_DEVICEINFO, RID_DEVICE_INFO, RIM_TYPEHID};
    let size = std::mem::size_of::<RAWINPUTDEVICELIST>() as u32;
    let mut count = 0;
    unsafe {
        if GetRawInputDeviceList(std::ptr::null_mut(), &mut count, size) == u32::MAX || count == 0 { return false; }
        let mut devices = vec![RAWINPUTDEVICELIST::default(); count as usize];
        let found = GetRawInputDeviceList(devices.as_mut_ptr(), &mut count, size);
        if found == u32::MAX { return false; }
        devices.iter().take(found as usize).filter(|dev| dev.dwType == RIM_TYPEHID).any(|dev| {
            let mut bytes = std::mem::size_of::<RID_DEVICE_INFO>() as u32;
            let mut info = RID_DEVICE_INFO { cbSize: bytes, ..Default::default() };
            if GetRawInputDeviceInfoW(dev.hDevice, RIDI_DEVICEINFO, (&mut info as *mut RID_DEVICE_INFO).cast(), &mut bytes) == u32::MAX { return false; }
            let hid = info.Anonymous.hid;
            is_steam_controller(hid.dwVendorId, hid.dwProductId)
        })
    }
}
#[cfg(not(windows))]
pub fn present() -> bool { false }

/// Steam's state for the prompt: a controller is there, and whether Steam runs.
#[derive(serde::Serialize)]
#[serde(rename_all = "camelCase")]
pub struct ControllerState {
    pub present: bool,
    pub steam_running: bool,
    /// Core 2.4.0: Core's own reader (SDL) has it open, so Steam's Desktop layout keys for it are doubles.
    pub sdl: bool,
}

/// Core 2.4.0: a pad SDL has open is a Steam Controller (its GUID holds the USB ids: vendor at bytes 4-5, product 8-9).
pub fn sdl_has_one() -> bool {
    crate::guide::connected_pads().iter().filter_map(|pad| pad.guid).any(|guid| {
        crate::eternal::pads::is_steam_controller(u16::from_le_bytes([guid[4], guid[5]]), u16::from_le_bytes([guid[8], guid[9]]))
    })
}

/// Core 3.4.0 (his 26 Dec log: dead controls in emulators with the Steam Controller): the pads an emulator's controller setup
/// is written for. A Steam Controller is given as the virtual Xbox pad Core Control plugs in for it as the game starts (the
/// first free XInput slot), because the emulators' own SDL can't read 28de:1304. Unchanged when Core Control won't run.
pub(crate) fn pads_for_emulators() -> Vec<crate::guide::ConnectedPad> {
    let pads = crate::guide::connected_pads();
    match crate::eternal::control::steam_controller_stand_in() {
        Some(product) if pads.iter().any(|pad| pad.guid.is_some_and(guid_is_steam)) => {
            let out = stand_in(pads, product);
            crate::log::info("[core:emu] a Steam Controller is set up in the emulator as Core Control's virtual Xbox pad");
            out
        }
        _ => pads,
    }
}

/// Core 3.4.0: the GUIDs of `pads_for_emulators`, for emulators set up by GUID (Eden).
pub(crate) fn pad_guids_for_emulators() -> Vec<[u8; 16]> { pads_for_emulators().into_iter().filter_map(|pad| pad.guid).collect() }

fn guid_is_steam(guid: [u8; 16]) -> bool {
    crate::eternal::pads::is_steam_controller(u16::from_le_bytes([guid[4], guid[5]]), u16::from_le_bytes([guid[8], guid[9]]))
}

/// Pure: each Steam Controller replaced by an XInput Xbox pad (Microsoft's id, `product`), on the first free XInput slot.
fn stand_in(pads: Vec<crate::guide::ConnectedPad>, product: u16) -> Vec<crate::guide::ConnectedPad> {
    let mut used: Vec<u32> = pads.iter().filter_map(|pad| pad.xinput_slot).collect();
    let name = if product == 0x028e { "Xbox 360 Controller" } else { "Xbox One S Controller" };
    let [low, high] = product.to_le_bytes();
    pads.into_iter().map(|pad| {
        if !pad.guid.is_some_and(guid_is_steam) { return pad; }
        let slot = (0..4u32).find(|slot| !used.contains(slot));
        if let Some(slot) = slot { used.push(slot); }
        crate::guide::ConnectedPad {
            // SDL's GUID for an XInput pad: USB bus, Microsoft's vendor, the product, 'x' for its XInput driver.
            guid: Some([0x03, 0x00, 0, 0, 0x5e, 0x04, 0, 0, low, high, 0, 0, 0, 0, b'x', 1]),
            sdl_name: Some(name.into()), sdl_player: pad.sdl_player, xinput_slot: slot,
        }
    }).collect()
}

pub fn state() -> ControllerState {
    let sdl = sdl_has_one();
    let present = sdl || present();
    let steam_running = present && {
        let mut sys = sysinfo::System::new();
        crate::steam_install::steam_running(&mut sys)
    };
    ControllerState { present, steam_running, sdl }
}

/// Starts Steam in the background (`-silent`), as Aster does before launching a game.
pub fn start_steam() -> Result<(), String> {
    let client = crate::library::steam::steam_client().ok_or("Steam isn't installed")?;
    #[cfg(windows)]
    let _permit = crate::aurelia_library::start_permit_here()?; // Core 3.3.0: not while a move or an update has Steam closed
    std::process::Command::new(client).arg("-silent").spawn().map(|_| ()).map_err(|error| format!("Couldn't start Steam: {error}"))
}

#[cfg(test)]
mod tests {
    #[test]
    fn only_the_controller_counts() {
        assert!(super::is_steam_controller(0x28de, 0x1304));
        assert!(super::is_steam_controller(0x28de, 0x1305));
        assert_eq!(super::name(0x1304), "Steam Controller");
        assert!(super::is_steam_controller(0x28de, 0x1142));
        assert!(super::is_steam_controller(0x28de, 0x1302));
        assert!(!super::is_steam_controller(0x28de, 0x11ff));
        assert!(!super::is_steam_controller(0x045e, 0x1142));
    }

    #[test]
    fn a_steam_controller_is_set_up_in_emulators_as_the_virtual_xbox_pad() {
        use crate::guide::ConnectedPad;
        let steam = ConnectedPad { guid: Some([5, 0, 0, 0, 0xde, 0x28, 0, 0, 0x04, 0x13, 0, 0, 0, 0, b'h', 0]),
            sdl_name: Some("Steam Controller".into()), sdl_player: Some(0), xinput_slot: None };
        let xbox = ConnectedPad { guid: Some([3, 0, 0, 0, 0x5e, 0x04, 0, 0, 0x13, 0x0b, 0, 0, 0, 0, b'x', 1]),
            sdl_name: Some("Xbox Series X Controller".into()), sdl_player: Some(1), xinput_slot: Some(0) };
        let out = super::stand_in(vec![steam, xbox], 0x02ea);
        assert_eq!(out[0].sdl_name.as_deref(), Some("Xbox One S Controller"));
        assert_eq!(out[0].xinput_slot, Some(1), "slot 0 is the real Xbox pad's");
        assert_eq!(out[0].guid.map(|guid| (guid[4], guid[5], guid[8], guid[9], guid[14])), Some((0x5e, 0x04, 0xea, 0x02, b'x')));
        assert_eq!(out[1].sdl_name.as_deref(), Some("Xbox Series X Controller"));
    }
}
