//! Core 2.2.0: the Bluetooth tile in Quick settings. Windows' own radio switch (Windows.Devices.Radios), the same one
//! the Action Center's Bluetooth button flips: no adapter is disabled, no driver touched, nothing unpaired.
//! A PC with no Bluetooth radio answers `present: false` and the tile hides.
use serde::Serialize;

#[derive(Clone, Debug, Default, Serialize, PartialEq, Eq)]
#[serde(rename_all = "camelCase")]
pub struct BluetoothRadio {
    /// The PC has a Bluetooth radio Windows lets Core see.
    pub present: bool,
    /// It's on.
    pub on: bool,
    /// Windows turned it off itself (a hardware switch, airplane mode with Bluetooth off by policy): Core can't turn it on.
    pub disabled: bool,
}

/// What `SetStateAsync` answered, in plain words for the tile (None: it went through).
#[cfg_attr(not(windows), allow(dead_code))]
fn refusal(status: i32) -> Option<&'static str> {
    match status {
        1 => None,
        2 => Some("Windows' privacy settings don't let Core switch Bluetooth. Settings › Privacy › Radios turns that on."),
        3 => Some("Windows won't let any app switch Bluetooth right now."),
        _ => Some("Windows didn't switch Bluetooth. Try it from Windows' own quick settings."),
    }
}

#[cfg(windows)]
mod platform {
    use super::BluetoothRadio;
    use windows::Devices::Radios::{Radio, RadioAccessStatus, RadioKind, RadioState};

    fn radios() -> windows::core::Result<Vec<Radio>> {
        let list = Radio::GetRadiosAsync()?.join()?;
        let mut found = Vec::new();
        for at in 0..list.Size()? {
            let radio = list.GetAt(at)?;
            if radio.Kind()? == RadioKind::Bluetooth { found.push(radio); }
        }
        Ok(found)
    }

    pub fn state() -> BluetoothRadio {
        let Ok(list) = radios() else { return BluetoothRadio::default() };
        if list.is_empty() { return BluetoothRadio::default(); }
        let states: Vec<RadioState> = list.iter().filter_map(|radio| radio.State().ok()).collect();
        let on = states.iter().any(|state| *state == RadioState::On);
        let disabled = !on && !states.is_empty() && states.iter().all(|state| *state == RadioState::Disabled);
        BluetoothRadio { present: true, on, disabled }
    }

    pub fn set(on: bool) -> Result<BluetoothRadio, String> {
        // Desktop apps are allowed by default; a "no" here is the player's own privacy setting.
        let access = Radio::RequestAccessAsync().and_then(|op| op.join()).unwrap_or(RadioAccessStatus::Unspecified);
        if access != RadioAccessStatus::Allowed && access != RadioAccessStatus::Unspecified {
            return Err(super::refusal(access.0).unwrap_or("Windows didn't switch Bluetooth.").into());
        }
        let list = radios().map_err(|error| format!("Core couldn't reach Windows' radios ({}).", error.code()))?;
        if list.is_empty() { return Err("This PC has no Bluetooth radio.".into()); }
        let target = if on { RadioState::On } else { RadioState::Off };
        let mut last = None;
        for radio in &list {
            if radio.State().ok() == Some(RadioState::Disabled) { continue; }
            match radio.SetStateAsync(target).and_then(|op| op.join()) {
                Ok(status) => if let Some(reason) = super::refusal(status.0) { last = Some(reason.to_owned()); },
                Err(error) => last = Some(format!("Windows didn't switch Bluetooth ({}).", error.code())),
            }
        }
        let now = state();
        if now.on == on { return Ok(now); }
        if now.disabled { return Err("Bluetooth is switched off in Windows itself (a hardware switch or airplane mode).".into()); }
        Err(last.unwrap_or_else(|| "Windows didn't switch Bluetooth.".into()))
    }
}

#[cfg(not(windows))]
mod platform {
    use super::BluetoothRadio;
    pub fn state() -> BluetoothRadio { BluetoothRadio::default() }
    pub fn set(_on: bool) -> Result<BluetoothRadio, String> { Err("This PC has no Bluetooth radio.".into()) }
}

/// The radio as it is now.
#[tauri::command]
pub async fn bluetooth_state() -> Result<BluetoothRadio, String> {
    tauri::async_runtime::spawn_blocking(platform::state).await.map_err(|_| "Core couldn't read Bluetooth.".to_owned())
}

/// Turns the radio on or off; answers the state it ended in.
#[tauri::command]
pub async fn bluetooth_set(on: bool) -> Result<BluetoothRadio, String> {
    let result = tauri::async_runtime::spawn_blocking(move || platform::set(on)).await.map_err(|_| "Core couldn't switch Bluetooth.".to_owned())?;
    match &result {
        Ok(state) => crate::log::info(&format!("[core] bluetooth: turned {} (now on={})", if on { "on" } else { "off" }, state.on)),
        Err(reason) => crate::log::warn(&format!("[core] bluetooth: couldn't turn {}: {reason}", if on { "on" } else { "off" })),
    }
    result
}

#[cfg(test)]
mod tests {
    use super::refusal;

    #[test]
    fn allowed_is_no_refusal() {
        assert_eq!(refusal(1), None);
    }

    #[test]
    fn every_refusal_says_something() {
        for status in [0, 2, 3, 7] { assert!(refusal(status).is_some_and(|line| !line.is_empty())); }
    }
}
