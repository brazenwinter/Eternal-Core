//! Core's secrets (the IsThereAnyDeal and gg.deals keys, the RomM sign-in, Live TV's addresses) in the Windows Credential Manager,
//! under "Core/<name>" for the signed-in Windows user. Never written to Core's settings, the repo or
//! the log. The frontend can set or clear a secret and ask whether one is set; it never reads one back.

/// The secrets Core keeps. Anything else is refused.
/// Core 1.2.0 adds Live TV's channel list and guide addresses (they often carry the provider's login);
/// Core 1.3.0 the gg.deals key, typed in Settings › Accounts next to IsThereAnyDeal's.
/// Core 1.4.0 adds Vibepollo's login (Settings › Streaming), for the host's own page on this PC.
/// Core 1.4.0 also adds the Home Assistant long-lived access token ("ha-token"), typed in Settings › Home Assistant.
/// Core 2.0.0 adds the Nexus Mods key ("nexus-key"), pasted on the phone page Forge shows (forge/phone.rs).
pub const NAMES: [&str; 24] = ["itad-key", "romm-username", "romm-password", "livetv-playlist", "livetv-guide", "ggdeals-key",
    "vibepollo-username", "vibepollo-password", "ha-token",
    // Core 2.0.0: Live TV providers 2 to 6 (livetv.rs)
    "livetv-playlist-2", "livetv-guide-2", "livetv-playlist-3", "livetv-guide-3", "livetv-playlist-4", "livetv-guide-4",
    "livetv-playlist-5", "livetv-guide-5", "livetv-playlist-6", "livetv-guide-6",
    // Core 2.0.0: Forge
    "nexus-key",
    // Core 2.5.0: clean box art (his own free SteamGridDB key; boxart.rs)
    "steamgriddb-key",
    // Core 3.4.0: scores, each with his own free key (scores.rs): BALLDONTLIE for the NBA, Highlightly for the NFL
    "balldontlie-key", "highlightly-key",
    // Core 3.4.0: Core's own public Simkl client_id, when the build doesn't carry it (simkl.rs). No secret is ever kept.
    "simkl-client-id"];

/// Core 1.4.0: secrets Core itself makes and keeps (the LG TV's pairing key). The frontend can't set or read them;
/// only their own module does, through `get_held` and `set_held`.
/// Core 3.1.0: RomM's client token from pairing by code (romm_pair.rs); never logged, never in a file.
/// Core 3.3.0: the Ubisoft sign-in for direct downloads (ubisoft_session.rs), in numbered parts ("ubisoft-session-a1"): it's
/// longer than one entry holds.
pub const HELD: [&str; 4] = ["lgtv-key", "romm-token", "ubisoft-session",
    // Core 3.4.0: the Simkl sign-in (simkl.rs)
    "simkl-token"];

fn is_part(name: &str) -> bool {
    name.strip_prefix("ubisoft-session-").is_some_and(|part| (2..=3).contains(&part.len()) && part.starts_with(['a', 'b'])
        && part[1..].bytes().all(|byte| byte.is_ascii_digit()))
}

fn target(name: &str) -> Result<String, String> {
    if NAMES.contains(&name) { Ok(format!("Core/{name}")) } else { Err("Unknown secret".into()) }
}

fn held_target(name: &str) -> Result<String, String> {
    if HELD.contains(&name) || is_part(name) { Ok(format!("Core/{name}")) } else { Err("Unknown secret".into()) }
}

/// A secret Core keeps for itself (HELD), never handed to the frontend.
pub fn get_held(name: &str) -> Option<String> { read(&held_target(name).ok()?) }
pub fn set_held(name: &str, value: &str) -> Result<(), String> { write(&held_target(name)?, value) }

pub fn get(name: &str) -> Option<String> { read(&target(name).ok()?) }
pub fn set(name: &str, value: &str) -> Result<(), String> { write(&target(name)?, value) }

#[cfg(windows)]
fn wide(text: &str) -> Vec<u16> { text.encode_utf16().chain(std::iter::once(0)).collect() }

#[cfg(windows)]
fn read(target: &str) -> Option<String> {
    use windows_sys::Win32::Security::Credentials::{CredFree, CredReadW, CREDENTIALW, CRED_TYPE_GENERIC};
    let target = wide(target);
    let mut found: *mut CREDENTIALW = std::ptr::null_mut();
    unsafe {
        if CredReadW(target.as_ptr(), CRED_TYPE_GENERIC, 0, &mut found) == 0 || found.is_null() { return None; }
        let credential = &*found;
        let bytes = std::slice::from_raw_parts(credential.CredentialBlob, credential.CredentialBlobSize as usize).to_vec();
        CredFree(found as *const core::ffi::c_void);
        String::from_utf8(bytes).ok().filter(|value| !value.is_empty())
    }
}

#[cfg(windows)]
fn write(target: &str, value: &str) -> Result<(), String> {
    use windows_sys::Win32::Security::Credentials::{CredDeleteW, CredWriteW, CREDENTIALW, CRED_PERSIST_LOCAL_MACHINE, CRED_TYPE_GENERIC};
    let mut target = wide(target);
    if value.is_empty() {
        unsafe { CredDeleteW(target.as_ptr(), CRED_TYPE_GENERIC, 0) };
        return Ok(());
    }
    let mut user = wide("Core");
    let mut blob = value.as_bytes().to_vec();
    let credential = CREDENTIALW {
        Type: CRED_TYPE_GENERIC,
        TargetName: target.as_mut_ptr(),
        CredentialBlobSize: blob.len() as u32,
        CredentialBlob: blob.as_mut_ptr(),
        Persist: CRED_PERSIST_LOCAL_MACHINE,
        UserName: user.as_mut_ptr(),
        ..Default::default()
    };
    let ok = unsafe { CredWriteW(&credential, 0) };
    blob.iter_mut().for_each(|byte| *byte = 0);
    if ok == 0 { Err("Couldn't save it in Windows' Credential Manager".into()) } else { Ok(()) }
}

#[cfg(not(windows))]
fn read(_target: &str) -> Option<String> { None }

#[cfg(not(windows))]
fn write(_target: &str, _value: &str) -> Result<(), String> { Err("Only on Windows".into()) }

/// Checks a value before it's kept: no control characters, a sane length (long enough for a playlist
/// address with its login; Credential Manager holds up to 2,560 bytes).
pub fn valid(value: &str) -> bool {
    value.len() <= 2048 && !value.chars().any(|ch| ch.is_control())
}
