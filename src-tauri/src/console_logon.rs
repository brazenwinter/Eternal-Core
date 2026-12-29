//! Signing in to Windows without the password, for a PC that starts in Gaming Mode like a console.
//!
//! It is Windows' own automatic sign-in (`AutoAdminLogon`). The person turns it on in Settings, and an
//! elevated one-shot copy of Aster (`--windows-autologon`) does the rest: Windows' own prompt asks for the
//! password, Windows checks it once, and it is kept as Windows' `DefaultPassword` LSA secret. The password
//! never reaches Aster's window, its files, its log, a command line or a plain registry value.
//!
//! What was there before, and what Aster wrote, is recorded first under `HKLM\SOFTWARE\LoZazaMastro\Aster`,
//! so turning it off or uninstalling (Setup.cs, `AutomaticSignIn`) puts it back. Locking Windows on leaving
//! Gaming Mode is in shell_mode.rs.

use serde::Serialize;

const DECLINED: &str = "Windows needs your permission for this change. Nothing was changed.";
const FAILED: &str = "Windows could not change automatic sign-in.";
const NOT_ACCEPTED: &str = "Windows did not accept the password. Check that this account has one, not only a PIN or Windows Hello, then try again.";

#[derive(Debug, Clone, Default, Serialize, PartialEq, Eq)]
#[serde(rename_all = "camelCase")]
pub struct AutoLogonStatus {
    /// Whether this account can use it: not for work or school accounts Windows checks online.
    pub available: bool,
    /// Windows signs in to the account in use by itself.
    pub enabled: bool,
    /// Aster set it up, so Aster also knows how to put everything back.
    pub managed: bool,
    /// Another account of this PC that Windows signs in to by itself.
    pub other_user: Option<String>,
    pub account: String,
    /// Windows accepts only Windows Hello for Microsoft accounts: turning this on lifts it.
    pub hello_only: bool,
    /// Windows asks for the password after sleep.
    pub wake_password: bool,
    /// Whether Aster can change that: with Modern Standby Windows follows another setting.
    pub wake_choice: bool,
}

#[derive(Debug, PartialEq, Eq)]
enum Action {
    Enable { account: String, owner: usize },
    Disable,
    WakePassword(bool),
}

impl Action {
    fn parse(arguments: &[String]) -> Option<Self> {
        match arguments {
            [verb, account, owner] if verb == "enable" && !account.trim().is_empty() =>
                Some(Self::Enable { account: account.clone(), owner: owner.parse().ok()? }),
            [verb] if verb == "disable" => Some(Self::Disable),
            [verb, wanted] if verb == "wake-password" => match wanted.as_str() {
                "on" => Some(Self::WakePassword(true)),
                "off" => Some(Self::WakePassword(false)),
                _ => None,
            },
            _ => None,
        }
    }
}

fn full_name(domain: &str, user: &str) -> String {
    let (domain, user) = (domain.trim(), user.trim());
    if domain.is_empty() || domain == "." { user.to_owned() } else { format!("{domain}\\{user}") }
}

/// The account signed in: its Windows name, and its e-mail when it is a Microsoft account.
#[derive(Debug, Clone, PartialEq, Eq)]
struct Account { domain: String, user: String, email: Option<String> }

const MICROSOFT: &str = "MicrosoftAccount";

impl Account {
    /// What Windows wants in `DefaultDomainName` and `DefaultUserName`.
    fn credentials(&self) -> (&str, &str) {
        match &self.email { Some(email) => (MICROSOFT, email), None => (&self.domain, &self.user) }
    }

    /// Whether Winlogon's two values name this account, in any of the ways Windows accepts.
    fn is(&self, domain: &str, user: &str) -> bool {
        let (mut domain, mut user) = (domain.trim(), user.trim());
        if let Some((before, after)) = user.split_once('\\') { (domain, user) = (before, after); }
        if user.is_empty() { return false; }
        if self.email.as_deref().is_some_and(|email| email.eq_ignore_ascii_case(user)) { return true; }
        user.eq_ignore_ascii_case(self.user.trim())
            && (domain.is_empty() || domain == "." || domain.eq_ignore_ascii_case(self.domain.trim()))
    }
}

/// Winlogon's values, as they are in the registry.
#[derive(Debug, Clone, Default, PartialEq, Eq)]
struct Winlogon { automatic: bool, domain: String, user: String }

fn classify(now: &Winlogon, ours: bool, account: &Account, hello_only: bool, wake_password: bool) -> AutoLogonStatus {
    let mine = now.automatic && account.is(&now.domain, &now.user);
    AutoLogonStatus {
        available: !account.domain.eq_ignore_ascii_case("AzureAD"),
        enabled: mine,
        managed: mine && ours,
        other_user: (now.automatic && !mine && !now.user.trim().is_empty()).then(|| full_name(
            if now.domain.eq_ignore_ascii_case(MICROSOFT) { "" } else { &now.domain }, &now.user)),
        account: account.email.clone().unwrap_or_else(|| account.user.clone()),
        hello_only: hello_only && account.email.is_some(),
        wake_password,
        wake_choice: true,
    }
}

fn scheme_name(data: (u32, u16, u16, [u8; 8])) -> String {
    let (first, second, third, last) = data;
    let last = u64::from_be_bytes(last);
    format!("{first:08x}-{second:04x}-{third:04x}-{:04x}-{:012x}", last >> 48, last & 0xffff_ffff_ffff)
}

fn scheme_from(text: &str) -> Option<(u32, u16, u16, [u8; 8])> {
    let parts: Vec<&str> = text.trim().split('-').collect();
    let [first, second, third, fourth, fifth] = parts[..] else { return None };
    if [first.len(), second.len(), third.len(), fourth.len(), fifth.len()] != [8, 4, 4, 4, 12] { return None; }
    let last = (u64::from(u16::from_str_radix(fourth, 16).ok()?) << 48) | u64::from_str_radix(fifth, 16).ok()?;
    Some((u32::from_str_radix(first, 16).ok()?, u16::from_str_radix(second, 16).ok()?,
        u16::from_str_radix(third, 16).ok()?, last.to_be_bytes()))
}

/// A power plan's setting as it was, plugged in and on battery; «-» where the plan has none.
fn wake_text(plugged: Option<u32>, battery: Option<u32>) -> String {
    let side = |value: Option<u32>| value.map_or_else(|| "-".to_owned(), |value| value.to_string());
    format!("{},{}", side(plugged), side(battery))
}

fn wake_from(text: &str) -> Option<(Option<u32>, Option<u32>)> {
    let side = |text: &str| match text.trim() { "-" => Some(None), value => value.parse().ok().map(Some) };
    let (plugged, battery) = text.split_once(',')?;
    Some((side(plugged)?, side(battery)?))
}

#[cfg(windows)]
mod native {
    use super::*;
    use std::ffi::c_void;
    use std::ptr::{null, null_mut};
    use windows_sys::core::GUID;
    use windows_sys::Win32::Foundation::{
        CloseHandle, GetLastError, LocalFree, ERROR_CANCELLED, ERROR_FILE_NOT_FOUND, HANDLE, HWND,
    };
    use windows_sys::Win32::NetworkManagement::NetManagement::{NetApiBufferFree, NetUserGetInfo, USER_INFO_24};
    use windows_sys::Win32::Security::Authentication::Identity::{
        LsaClose, LsaFreeMemory, LsaNtStatusToWinError, LsaOpenPolicy, LsaRetrievePrivateData, LsaStorePrivateData,
        LSA_HANDLE, LSA_OBJECT_ATTRIBUTES, LSA_UNICODE_STRING, POLICY_CREATE_SECRET, POLICY_GET_PRIVATE_INFORMATION,
    };
    use windows_sys::Win32::Security::Credentials::{
        CredPackAuthenticationBufferW, CredUIPromptForWindowsCredentialsW, CredUnPackAuthenticationBufferW,
        CREDUIWIN_GENERIC, CREDUIWIN_IN_CRED_ONLY, CREDUI_INFOW,
    };
    use windows_sys::Win32::Security::{LogonUserW, LOGON32_LOGON_INTERACTIVE, LOGON32_PROVIDER_DEFAULT};
    use windows_sys::Win32::System::Com::CoTaskMemFree;
    use windows_sys::Win32::System::Power::{
        GetPwrCapabilities, PowerEnumerate, PowerGetActiveScheme, PowerReadACValueIndex, PowerReadDCValueIndex,
        PowerSetActiveScheme, PowerWriteACValueIndex, PowerWriteDCValueIndex, ACCESS_SCHEME, SYSTEM_POWER_CAPABILITIES,
    };
    use windows_sys::Win32::System::RemoteDesktop::{
        WTSDomainName, WTSFreeMemory, WTSQuerySessionInformationW, WTSUserName, WTS_CURRENT_SESSION,
    };
    use winreg::enums::{HKEY_LOCAL_MACHINE, KEY_ALL_ACCESS, KEY_READ, KEY_SET_VALUE, KEY_WOW64_64KEY};
    use winreg::RegKey;

    const WINLOGON: &str = r"SOFTWARE\Microsoft\Windows NT\CurrentVersion\Winlogon";
    const PASSWORDLESS: &str = r"SOFTWARE\Microsoft\Windows NT\CurrentVersion\PasswordLess\Device";
    const PASSWORDLESS_VALUE: &str = "DevicePasswordLessBuildVersion";
    /// Setup.cs reads the same key when Aster is uninstalled: its names stay as they are.
    const ASTER: &str = r"SOFTWARE\LoZazaMastro\Aster";
    const RECORD: &str = "AutoLogon";
    const WAKE_RECORD: &str = "PreviousWakePassword";
    /// Everything turning it on changes in Winlogon.
    const WINLOGON_VALUES: [&str; 5] = ["AutoAdminLogon", "DefaultDomainName", "DefaultUserName", "DefaultPassword", "AutoLogonCount"];
    /// Windows' protected place for the automatic sign-in password; nothing removes it.
    const PASSWORD: &str = "DefaultPassword";
    /// Beside it, a salted digest of the password Aster wrote. Windows puts whoever signed in last in Winlogon's
    /// names, so they alone do not tell whose password is kept. Setup.cs reads it too.
    const MARK: &str = "L$AsterAutomaticSignIn";
    /// Windows' power setting for the password after sleep, and the group it is in.
    const NO_SUBGROUP: GUID = GUID::from_u128(0xfea3413e_7e05_4911_9a71_700331f1c294);
    const WAKE_PASSWORD: GUID = GUID::from_u128(0x0e796bdb_100d_47d6_a2d5_f7d2daa51f51);

    const DONE: i32 = 0;
    const EXIT_FAILED: i32 = 1;
    const EXIT_CANCELLED: i32 = 2;
    const EXIT_NOT_ACCEPTED: i32 = 3;

    /// Text that is wiped before its memory is given back.
    struct Secret(Vec<u16>);

    impl Secret {
        fn text(&self) -> &[u16] { &self.0[..self.0.iter().position(|&unit| unit == 0).unwrap_or(self.0.len())] }
    }

    impl Drop for Secret {
        fn drop(&mut self) { wipe(self.0.as_mut_ptr().cast(), self.0.len() * 2); }
    }

    fn wipe(start: *mut u8, length: usize) {
        for at in 0..length { unsafe { std::ptr::write_volatile(start.add(at), 0); } }
        std::sync::atomic::compiler_fence(std::sync::atomic::Ordering::SeqCst);
    }

    fn wide(text: &str) -> Vec<u16> { text.encode_utf16().chain([0]).collect() }

    fn machine(path: &str, access: u32) -> std::io::Result<RegKey> {
        RegKey::predef(HKEY_LOCAL_MACHINE).open_subkey_with_flags(path, access | KEY_WOW64_64KEY)
    }

    fn record(access: u32) -> std::io::Result<RegKey> { machine(&format!(r"{ASTER}\{RECORD}"), access) }

    fn session(what: i32) -> Option<String> {
        unsafe {
            let (mut text, mut bytes) = (null_mut(), 0);
            if WTSQuerySessionInformationW(null_mut(), WTS_CURRENT_SESSION, what, &mut text, &mut bytes) == 0 { return None; }
            let units = std::slice::from_raw_parts(text as *const u16, bytes as usize / 2);
            let read = String::from_utf16_lossy(units).trim_end_matches('\0').to_owned();
            WTSFreeMemory(text.cast());
            Some(read)
        }
    }

    /// The Microsoft account a local account belongs to.
    fn email(user: &str) -> Option<String> {
        unsafe {
            let mut info: *mut u8 = null_mut();
            if NetUserGetInfo(null(), wide(user).as_ptr(), 24, &mut info) != 0 || info.is_null() { return None; }
            let found = &*info.cast::<USER_INFO_24>();
            let name = found.usri24_internet_principal_name;
            let email = (found.usri24_internet_identity != 0 && !name.is_null()).then(|| {
                let length = (0..).take_while(|&at| *name.add(at) != 0).count();
                String::from_utf16_lossy(std::slice::from_raw_parts(name, length))
            });
            NetApiBufferFree(info.cast());
            email.filter(|email| email.contains('@'))
        }
    }

    /// The account at the PC, also from the elevated copy that another administrator approved.
    fn account() -> Option<Account> {
        let (domain, user) = (session(WTSDomainName)?, session(WTSUserName)?);
        if user.trim().is_empty() { return None; }
        let local = std::env::var("COMPUTERNAME").is_ok_and(|name| name.eq_ignore_ascii_case(domain.trim()));
        let email = if local { email(&user) } else { None };
        Some(Account { domain, user, email })
    }

    fn winlogon() -> Winlogon {
        let Ok(key) = machine(WINLOGON, KEY_READ) else { return Winlogon::default() };
        let text = |name: &str| key.get_value::<String, _>(name).unwrap_or_default();
        Winlogon { automatic: text("AutoAdminLogon").trim() == "1", domain: text("DefaultDomainName"), user: text("DefaultUserName") }
    }

    /// Whether Windows still has what Aster wrote, and not what someone set afterwards.
    fn ours(now: &Winlogon) -> bool {
        let Ok(key) = record(KEY_READ) else { return false };
        let same = |name: &str, value: &str| key.get_value::<String, _>(name).is_ok_and(|kept| kept.eq_ignore_ascii_case(value));
        same("Domain", &now.domain) && same("User", &now.user)
    }

    fn hello_only() -> bool {
        machine(PASSWORDLESS, KEY_READ).and_then(|key| key.get_value::<u32, _>(PASSWORDLESS_VALUE)).is_ok_and(|value| value != 0)
    }

    // ------------------------------------------------------------ the password after sleep

    fn active_plan() -> Option<GUID> {
        let mut plan = null_mut();
        if unsafe { PowerGetActiveScheme(null_mut(), &mut plan) } != 0 || plan.is_null() { return None; }
        let found = unsafe { *plan };
        unsafe { LocalFree(plan.cast()) };
        Some(found)
    }

    fn plans() -> Vec<GUID> {
        (0..256).map_while(|index| {
            let (mut plan, mut size) = (GUID::from_u128(0), std::mem::size_of::<GUID>() as u32);
            let read = unsafe { PowerEnumerate(null_mut(), null(), null(), ACCESS_SCHEME, index, (&raw mut plan).cast(), &mut size) };
            (read == 0).then_some(plan)
        }).collect()
    }

    fn wake_values(plan: &GUID) -> (Option<u32>, Option<u32>) {
        let (mut plugged, mut battery) = (0, 0);
        unsafe {
            let first = PowerReadACValueIndex(null_mut(), plan, &NO_SUBGROUP, &WAKE_PASSWORD, &mut plugged);
            let second = PowerReadDCValueIndex(null_mut(), plan, &NO_SUBGROUP, &WAKE_PASSWORD, &mut battery);
            ((first == 0).then_some(plugged), (second == 0).then_some(battery))
        }
    }

    fn write_wake(plan: &GUID, plugged: Option<u32>, battery: Option<u32>) -> bool {
        let mut written = true;
        if let Some(value) = plugged {
            written &= unsafe { PowerWriteACValueIndex(null_mut(), plan, &NO_SUBGROUP, &WAKE_PASSWORD, value) } == 0;
        }
        if let Some(value) = battery {
            written &= unsafe { PowerWriteDCValueIndex(null_mut(), plan, &NO_SUBGROUP, &WAKE_PASSWORD, value) } == 0;
        }
        written
    }

    fn refresh_plan() {
        if let Some(plan) = active_plan() { unsafe { PowerSetActiveScheme(null_mut(), &plan); } }
    }

    fn wake_password() -> bool {
        let Some(plan) = active_plan() else { return false };
        let (plugged, battery) = wake_values(&plan);
        plugged.is_some_and(|value| value != 0) || battery.is_some_and(|value| value != 0)
    }

    /// With Modern Standby the power plan's setting has no effect.
    fn modern_standby() -> bool {
        let mut power: SYSTEM_POWER_CAPABILITIES = unsafe { std::mem::zeroed() };
        (unsafe { GetPwrCapabilities(&mut power) }) && power.AoAc
    }

    /// No password after sleep in any power plan, each one's own choice written down first.
    fn drop_wake_password() -> Result<(), i32> {
        let (kept, _) = RegKey::predef(HKEY_LOCAL_MACHINE)
            .create_subkey_with_flags(format!(r"{ASTER}\{RECORD}"), KEY_ALL_ACCESS | KEY_WOW64_64KEY).map_err(|_| EXIT_FAILED)?;
        let (saved, _) = kept.create_subkey_with_flags(WAKE_RECORD, KEY_READ | KEY_SET_VALUE | KEY_WOW64_64KEY).map_err(|_| EXIT_FAILED)?;
        let mut written = true;
        for plan in plans() {
            let (plugged, battery) = wake_values(&plan);
            let (plugged_on, battery_on) = (plugged.is_some_and(|value| value != 0), battery.is_some_and(|value| value != 0));
            if !plugged_on && !battery_on { continue; }
            let name = scheme_name((plan.data1, plan.data2, plan.data3, plan.data4));
            // One side can have been turned on in Windows since the other was written down.
            let (old_plugged, old_battery) = saved.get_value::<String, _>(&name).ok().and_then(|text| wake_from(&text)).unwrap_or_default();
            let text = wake_text(plugged.filter(|_| plugged_on).or(old_plugged), battery.filter(|_| battery_on).or(old_battery));
            if saved.set_value(&name, &text).is_err() {
                written = false;
                continue;
            }
            written &= write_wake(&plan, plugged_on.then_some(0), battery_on.then_some(0));
        }
        refresh_plan();
        if written { return Ok(()); }
        restore_wake_password();
        Err(EXIT_FAILED)
    }

    /// Every power plan as it was. One changed since then in Windows is left alone.
    fn restore_wake_password() -> bool {
        let Ok(kept) = record(KEY_ALL_ACCESS) else { return true };
        let Ok(saved) = kept.open_subkey_with_flags(WAKE_RECORD, KEY_READ | KEY_WOW64_64KEY) else { return true };
        let mut written = true;
        for name in saved.enum_values().flatten().map(|(name, _)| name) {
            let Some((plugged, battery)) = saved.get_value::<String, _>(&name).ok().and_then(|text| wake_from(&text)) else { continue };
            let Some((data1, data2, data3, data4)) = scheme_from(&name) else { continue };
            let plan = GUID { data1, data2, data3, data4 };
            let (plugged_now, battery_now) = wake_values(&plan);
            written &= write_wake(&plan, plugged.filter(|_| plugged_now == Some(0)), battery.filter(|_| battery_now == Some(0)));
        }
        refresh_plan();
        drop(saved);
        if written { let _ = kept.delete_subkey_all(WAKE_RECORD); }
        written
    }

    // ------------------------------------------------------------ the password

    /// Windows' own prompt, with the account already written and fixed. The password never leaves this process.
    fn ask_password(name: &str, owner: usize) -> Result<Secret, i32> {
        let (user, nothing) = (wide(name), wide(""));
        let mut size = 0;
        unsafe { CredPackAuthenticationBufferW(0, user.as_ptr(), nothing.as_ptr(), null_mut(), &mut size) };
        let mut filled = vec![0u8; size as usize];
        if size == 0 || unsafe { CredPackAuthenticationBufferW(0, user.as_ptr(), nothing.as_ptr(), filled.as_mut_ptr(), &mut size) } == 0 {
            return Err(EXIT_FAILED);
        }
        let (caption, message) = (wide("Aster"), wide(name));
        let window = CREDUI_INFOW {
            cbSize: std::mem::size_of::<CREDUI_INFOW>() as u32,
            hwndParent: owner as HWND,
            pszMessageText: message.as_ptr(),
            pszCaptionText: caption.as_ptr(),
            hbmBanner: null_mut(),
        };
        let (mut package, mut answer, mut length): (u32, *mut c_void, u32) = (0, null_mut(), 0);
        let asked = unsafe {
            CredUIPromptForWindowsCredentialsW(&window, 0, &mut package, filled.as_ptr().cast(), size, &mut answer, &mut length,
                null_mut(), CREDUIWIN_GENERIC | CREDUIWIN_IN_CRED_ONLY)
        };
        if asked != 0 || answer.is_null() { return Err(if asked == ERROR_CANCELLED { EXIT_CANCELLED } else { EXIT_FAILED }); }
        let (mut users, mut domains, mut passwords) = (0, 0, 0);
        let mut password = unsafe {
            CredUnPackAuthenticationBufferW(0, answer, length, null_mut(), &mut users, null_mut(), &mut domains, null_mut(), &mut passwords);
            Secret(vec![0; passwords as usize + 1])
        };
        let (mut typed, mut domain) = (vec![0u16; users as usize + 1], vec![0u16; domains as usize + 1]);
        (users, domains, passwords) = (typed.len() as u32, domain.len() as u32, password.0.len() as u32);
        let read = unsafe {
            CredUnPackAuthenticationBufferW(0, answer, length, typed.as_mut_ptr(), &mut users, domain.as_mut_ptr(), &mut domains,
                password.0.as_mut_ptr(), &mut passwords)
        };
        wipe(answer.cast(), length as usize);
        unsafe { CoTaskMemFree(answer) };
        if read == 0 { return Err(EXIT_FAILED); }
        let end = password.0.iter().position(|&unit| unit == 0).unwrap_or(password.0.len() - 1);
        // Wiped as a whole at the end: only its length is shortened.
        for unit in &mut password.0[end..] { *unit = 0; }
        if end == 0 { return Err(EXIT_NOT_ACCEPTED); }
        Ok(password)
    }

    /// One check, never repeated: Windows locks an account after a few wrong passwords.
    fn accepted(domain: &str, user: &str, password: &Secret) -> bool {
        let mut token: HANDLE = null_mut();
        let ok = unsafe {
            LogonUserW(wide(user).as_ptr(), wide(domain).as_ptr(), password.0.as_ptr(), LOGON32_LOGON_INTERACTIVE,
                LOGON32_PROVIDER_DEFAULT, &mut token)
        };
        if !token.is_null() { unsafe { CloseHandle(token) }; }
        ok != 0
    }

    fn lsa_text(units: &[u16]) -> LSA_UNICODE_STRING {
        let bytes = (units.len().min(u16::MAX as usize / 2) * 2) as u16;
        LSA_UNICODE_STRING { Length: bytes, MaximumLength: bytes, Buffer: units.as_ptr().cast_mut() }
    }

    fn open_policy(access: i32) -> Result<LSA_HANDLE, i32> {
        let mut attributes: LSA_OBJECT_ATTRIBUTES = unsafe { std::mem::zeroed() };
        attributes.Length = std::mem::size_of::<LSA_OBJECT_ATTRIBUTES>() as u32;
        let mut policy: LSA_HANDLE = 0;
        if unsafe { LsaOpenPolicy(null(), &attributes, access as u32, &mut policy) } == 0 { Ok(policy) } else { Err(EXIT_FAILED) }
    }

    /// Writes one of Windows' LSA secrets, or removes it.
    fn store_private(name: &str, value: Option<&[u16]>) -> Result<(), i32> {
        let policy = open_policy(POLICY_CREATE_SECRET)?;
        let name: Vec<u16> = name.encode_utf16().collect();
        let name = lsa_text(&name);
        let stored = match value {
            Some(value) => unsafe { LsaStorePrivateData(policy, &name, &lsa_text(value)) },
            None => unsafe { LsaStorePrivateData(policy, &name, null()) },
        };
        let missing = stored != 0 && unsafe { LsaNtStatusToWinError(stored) } == ERROR_FILE_NOT_FOUND;
        unsafe { LsaClose(policy) };
        if stored == 0 || value.is_none() && missing { Ok(()) } else { Err(EXIT_FAILED) }
    }

    /// One of Windows' LSA secrets, or nothing when there is none.
    fn read_private(name: &str) -> Result<Option<Secret>, i32> {
        let policy = open_policy(POLICY_GET_PRIVATE_INFORMATION)?;
        let name: Vec<u16> = name.encode_utf16().collect();
        let mut found: *mut LSA_UNICODE_STRING = null_mut();
        let read = unsafe { LsaRetrievePrivateData(policy, &lsa_text(&name), &mut found) };
        let missing = read != 0 && unsafe { LsaNtStatusToWinError(read) } == ERROR_FILE_NOT_FOUND;
        unsafe { LsaClose(policy) };
        if read != 0 { return if missing { Ok(None) } else { Err(EXIT_FAILED) }; }
        if found.is_null() { return Ok(None); }
        unsafe {
            let (start, bytes) = ((*found).Buffer, (*found).Length as usize);
            let value = (!start.is_null()).then(|| {
                let copy = Secret(std::slice::from_raw_parts(start, bytes / 2).to_vec());
                wipe(start.cast(), bytes);
                copy
            });
            LsaFreeMemory(found.cast());
            Ok(value)
        }
    }

    /// Eight units of salt, then the SHA-256 of the salt and the password.
    fn mark_of(password: &[u16]) -> Result<Vec<u16>, i32> {
        use sha2::{Digest, Sha256};
        let mut salt = [0u8; 16];
        getrandom::getrandom(&mut salt).map_err(|_| EXIT_FAILED)?;
        let mut digest = Sha256::new();
        digest.update(salt);
        for unit in password { digest.update(unit.to_le_bytes()); }
        let digest = digest.finalize();
        Ok(salt.iter().chain(digest.iter()).copied().collect::<Vec<u8>>()
            .chunks_exact(2).map(|pair| u16::from_le_bytes([pair[0], pair[1]])).collect())
    }

    // ------------------------------------------------------------ the elevated copy

    /// What Windows had, and what it is about to have. Written before anything changes, or nothing does.
    fn write_record(account: &Account, before: &Winlogon) -> std::io::Result<()> {
        let access = KEY_ALL_ACCESS | KEY_WOW64_64KEY;
        let (key, _) = RegKey::predef(HKEY_LOCAL_MACHINE).create_subkey_with_flags(format!(r"{ASTER}\{RECORD}"), access)?;
        let (domain, user) = account.credentials();
        // Turned on again over Aster's own: what was there first stays written.
        if !ours(before) {
            key.set_value("PreviousDomain", &before.domain)?;
            key.set_value("PreviousUser", &before.user)?;
        }
        key.set_value("Domain", &domain)?;
        key.set_value("User", &user)
    }

    fn enable(expected: &str, owner: usize) -> Result<(), i32> {
        let account = account().ok_or(EXIT_FAILED)?;
        // The account asked in Settings and the one at the PC now.
        if !full_name(&account.domain, &account.user).eq_ignore_ascii_case(expected.trim()) { return Err(EXIT_FAILED); }
        let (domain, user) = account.credentials();
        let shown = account.email.clone().unwrap_or_else(|| full_name(&account.domain, &account.user));
        let password = ask_password(&shown, owner)?;
        if !accepted(domain, user, &password) { return Err(EXIT_NOT_ACCEPTED); }

        // All that is about to change, read first: a failure gives back exactly this, which can be an
        // automatic sign-in somebody else set.
        let key = machine(WINLOGON, KEY_READ | KEY_SET_VALUE).map_err(|_| EXIT_FAILED)?;
        let before = winlogon();
        let values = WINLOGON_VALUES.map(|name| (name, key.get_raw_value(name).ok()));
        let (old_password, old_mark) = (read_private(PASSWORD)?, read_private(MARK)?);
        let old_record: Option<Vec<_>> = record(KEY_READ).ok().map(|kept| kept.enum_values().flatten().collect());
        let mark = mark_of(password.text())?;
        let written = write_record(&account, &before).map_err(|_| EXIT_FAILED)
            .and_then(|()| store_private(MARK, Some(&mark)))
            .and_then(|()| store_private(PASSWORD, Some(password.text())))
            .and_then(|()| key.set_value("DefaultDomainName", &domain).and_then(|()| key.set_value("DefaultUserName", &user))
                .and_then(|()| key.set_value("AutoAdminLogon", &"1")).map_err(|_| EXIT_FAILED));
        drop(password);
        if written.is_err() {
            let _ = store_private(PASSWORD, old_password.as_ref().map(Secret::text));
            let _ = store_private(MARK, old_mark.as_ref().map(|mark| &mark.0[..]));
            for (name, value) in &values {
                let _ = match value { Some(value) => key.set_raw_value(name, value), None => key.delete_value(name) };
            }
            match (old_record, record(KEY_ALL_ACCESS)) {
                (Some(old), Ok(kept)) => for (name, value) in &old { let _ = kept.set_raw_value(name, value); },
                (None, _) => { let _ = machine(ASTER, KEY_ALL_ACCESS).and_then(|aster| aster.delete_subkey_all(RECORD)); }
                _ => {}
            }
            return written;
        }
        // A copy in clear left by another program would be read by anyone, and used before the protected one.
        let _ = key.delete_value("DefaultPassword");
        let _ = key.delete_value("AutoLogonCount");
        // Windows Hello alone cannot sign in by itself. It concerns Microsoft accounts only.
        if account.email.is_some() {
            if let (Ok(key), Ok(kept)) = (machine(PASSWORDLESS, KEY_READ | KEY_SET_VALUE), record(KEY_ALL_ACCESS)) {
                if let Ok(value) = key.get_value::<u32, _>(PASSWORDLESS_VALUE).map_err(|_| ()).and_then(|value| if value == 0 { Err(()) } else { Ok(value) }) {
                    if kept.set_value("PreviousPasswordLess", &value).is_ok() { let _ = key.set_value(PASSWORDLESS_VALUE, &0u32); }
                }
            }
        }
        Ok(())
    }

    /// Automatic sign-in off, the password forgotten and Windows as it was before Aster. The names too, unless
    /// someone changed them since.
    fn undo(names: bool) -> Result<(), i32> {
        store_private(PASSWORD, None)?;
        let _ = store_private(MARK, None);
        let key = machine(WINLOGON, KEY_READ | KEY_SET_VALUE).map_err(|_| EXIT_FAILED)?;
        key.set_value("AutoAdminLogon", &"0").map_err(|_| EXIT_FAILED)?;
        let _ = key.delete_value("DefaultPassword");
        let _ = key.delete_value("AutoLogonCount");
        let Ok(kept) = record(KEY_ALL_ACCESS) else { return Ok(()) };
        if names {
            for (from, to) in [("PreviousDomain", "DefaultDomainName"), ("PreviousUser", "DefaultUserName")] {
                if let Ok(value) = kept.get_value::<String, _>(from) { let _ = key.set_value(to, &value); }
            }
        }
        if let Ok(value) = kept.get_value::<u32, _>("PreviousPasswordLess") {
            if let Ok(hello) = machine(PASSWORDLESS, KEY_READ | KEY_SET_VALUE) {
                hello.set_value(PASSWORDLESS_VALUE, &value).map_err(|_| EXIT_FAILED)?;
            }
        }
        // The record stays until everything it holds is back.
        if !restore_wake_password() { return Err(EXIT_FAILED); }
        drop(kept);
        machine(ASTER, KEY_ALL_ACCESS).and_then(|aster| aster.delete_subkey_all(RECORD)).map_err(|_| EXIT_FAILED)
    }

    fn disable() -> Result<(), i32> {
        let now = winlogon();
        // Another account's automatic sign-in is not this one's to remove.
        if now.automatic && !ours(&now) && !account().is_some_and(|account| account.is(&now.domain, &now.user)) { return Err(EXIT_FAILED); }
        undo(ours(&now))
    }

    fn set_wake_password(wanted: bool) -> Result<(), i32> {
        // Also over an automatic sign-in this account already had: only the power plans are written down.
        let now = winlogon();
        if !now.automatic || !account().is_some_and(|account| account.is(&now.domain, &now.user)) { return Err(EXIT_FAILED); }
        if !wanted { return drop_wake_password(); }
        if !restore_wake_password() { return Err(EXIT_FAILED); }
        if wake_password() { return Ok(()); }
        // It was already off before Aster, so there was nothing to put back: it is turned on as asked.
        let plan = active_plan().ok_or(EXIT_FAILED)?;
        if !write_wake(&plan, Some(1), Some(1)) { return Err(EXIT_FAILED); }
        refresh_plan();
        Ok(())
    }

    pub fn run_from_command_line() -> ! {
        let arguments: Vec<String> = std::env::args().skip(2).collect();
        let done = match Action::parse(&arguments) {
            Some(Action::Enable { account, owner }) => enable(&account, owner),
            Some(Action::Disable) => disable(),
            Some(Action::WakePassword(wanted)) => set_wake_password(wanted),
            None => Err(EXIT_FAILED),
        };
        std::process::exit(done.err().unwrap_or(DONE))
    }

    // ------------------------------------------------------------ Aster

    pub fn status() -> Result<AutoLogonStatus, String> {
        let account = account().ok_or(FAILED)?;
        let now = winlogon();
        Ok(AutoLogonStatus { wake_choice: !modern_standby(), ..classify(&now, ours(&now), &account, hello_only(), wake_password()) })
    }

    pub fn change(wanted: Change, owner: usize) -> Result<AutoLogonStatus, String> {
        let (line, note) = match wanted {
            Change::SignIn(true) => {
                let account = account().ok_or(FAILED)?;
                (format!("enable \"{}\" {owner}", full_name(&account.domain, &account.user)), "automatic sign-in on")
            }
            Change::SignIn(false) => ("disable".to_owned(), "automatic sign-in off"),
            Change::WakePassword(true) => ("wake-password on".to_owned(), "password after sleep back"),
            Change::WakePassword(false) => ("wake-password off".to_owned(), "no password after sleep"),
        };
        let code = elevated(&line, owner)?;
        crate::log::info(&format!("windows sign-in: {note}, code {code}"));
        match code {
            DONE => status(),
            EXIT_CANCELLED => Err(DECLINED.into()),
            EXIT_NOT_ACCEPTED => Err(NOT_ACCEPTED.into()),
            _ => Err(FAILED.into()),
        }
    }

    fn elevated(arguments: &str, owner: usize) -> Result<i32, String> {
        use windows_sys::Win32::System::Threading::{GetExitCodeProcess, WaitForSingleObject, INFINITE};
        use windows_sys::Win32::UI::Shell::{ShellExecuteExW, SEE_MASK_NOASYNC, SEE_MASK_NOCLOSEPROCESS, SHELLEXECUTEINFOW};
        let exe = std::env::current_exe().map_err(|_| FAILED)?;
        let (file, verb, line) = (wide(&exe.to_string_lossy()), wide("runas"), wide(&format!("--windows-autologon {arguments}")));
        unsafe {
            let mut info: SHELLEXECUTEINFOW = std::mem::zeroed();
            info.cbSize = std::mem::size_of::<SHELLEXECUTEINFOW>() as u32;
            info.fMask = SEE_MASK_NOCLOSEPROCESS | SEE_MASK_NOASYNC;
            info.hwnd = owner as HWND;
            info.lpVerb = verb.as_ptr();
            info.lpFile = file.as_ptr();
            info.lpParameters = line.as_ptr();
            if ShellExecuteExW(&mut info) == 0 {
                return Err(if GetLastError() == ERROR_CANCELLED { DECLINED } else { FAILED }.into());
            }
            if info.hProcess.is_null() { return Err(FAILED.into()); }
            WaitForSingleObject(info.hProcess, INFINITE);
            let mut code = EXIT_FAILED as u32;
            let read = GetExitCodeProcess(info.hProcess, &mut code);
            CloseHandle(info.hProcess);
            Ok(if read == 0 { EXIT_FAILED } else { code as i32 })
        }
    }
}

/// Started elevated from Settings, for one change (main.rs).
pub fn run_from_command_line() {
    #[cfg(windows)]
    native::run_from_command_line();
}

#[derive(Clone, Copy)]
enum Change { SignIn(bool), WakePassword(bool) }

async fn change(app: tauri::AppHandle, wanted: Change) -> Result<AutoLogonStatus, String> {
    #[cfg(windows)]
    {
        use tauri::Manager;
        // The tests' copy of Aster never touches how this PC signs in.
        if crate::isolated_data_dir().is_some() { return Err(FAILED.into()); }
        let owner = app.get_webview_window("main").and_then(|window| window.hwnd().ok()).map_or(0, |window| window.0 as usize);
        return tauri::async_runtime::spawn_blocking(move || native::change(wanted, owner)).await.map_err(|error| error.to_string())?;
    }
    #[cfg(not(windows))]
    { let _ = (app, wanted); Err(FAILED.into()) }
}

#[tauri::command]
pub async fn windows_autologon_status() -> Result<AutoLogonStatus, String> {
    #[cfg(windows)]
    {
        if crate::isolated_data_dir().is_some() { return Ok(AutoLogonStatus::default()); }
        return tauri::async_runtime::spawn_blocking(native::status).await.map_err(|error| error.to_string())?;
    }
    #[cfg(not(windows))]
    Ok(AutoLogonStatus::default())
}

#[tauri::command]
pub async fn windows_autologon_set(app: tauri::AppHandle, enabled: bool) -> Result<AutoLogonStatus, String> {
    // Core: off until he turns it on (settings `eternal.windowsSignIn`, eternal/aster_guards.rs). Turning it off always works.
    if enabled && !crate::eternal::aster_guards::windows_sign_in(&app) {
        crate::log::info("windows sign-in: not turned on, Core's switch for it is off");
        return Err("Automatic sign-in is off in Core.".into());
    }
    change(app, Change::SignIn(enabled)).await
}

#[tauri::command]
pub async fn windows_wake_password_set(app: tauri::AppHandle, enabled: bool) -> Result<AutoLogonStatus, String> {
    change(app, Change::WakePassword(enabled)).await
}

#[cfg(test)]
mod tests {
    use super::*;

    fn local() -> Account { Account { domain: "PC".into(), user: "Sofa".into(), email: None } }
    fn microsoft() -> Account { Account { email: Some("sofa@example.com".into()), ..local() } }
    fn windows(automatic: bool, domain: &str, user: &str) -> Winlogon {
        Winlogon { automatic, domain: domain.into(), user: user.into() }
    }

    #[test]
    fn only_complete_requests_are_accepted() {
        let parse = |arguments: &[&str]| Action::parse(&arguments.iter().map(|text| text.to_string()).collect::<Vec<_>>());
        assert_eq!(parse(&["enable", r"PC\Sofa", "42"]), Some(Action::Enable { account: r"PC\Sofa".into(), owner: 42 }));
        assert_eq!(parse(&["disable"]), Some(Action::Disable));
        assert_eq!(parse(&["wake-password", "off"]), Some(Action::WakePassword(false)));
        for wrong in [&["enable"][..], &["enable", " ", "0"], &["enable", r"PC\Sofa", "x"], &["wake-password"], &["disable", "now"], &[]] {
            assert_eq!(parse(wrong), None, "{wrong:?}");
        }
    }

    #[test]
    fn a_microsoft_account_signs_in_with_its_address() {
        assert_eq!(local().credentials(), ("PC", "Sofa"));
        assert_eq!(microsoft().credentials(), ("MicrosoftAccount", "sofa@example.com"));
    }

    #[test]
    fn the_account_is_recognized_in_every_form_windows_accepts() {
        for (domain, user) in [("PC", "sofa"), ("", "Sofa"), (".", "Sofa"), ("", r"PC\Sofa")] {
            assert!(local().is(domain, user), "{domain} {user}");
        }
        for (domain, user) in [("MicrosoftAccount", "SOFA@example.com"), ("", r"MicrosoftAccount\sofa@example.com"), ("PC", "Sofa")] {
            assert!(microsoft().is(domain, user), "{domain} {user}");
        }
        for (domain, user) in [("PC", "Guest"), ("OTHER", "Sofa"), ("", ""), ("MicrosoftAccount", "sofa@example.com")] {
            assert!(!local().is(domain, user), "{domain} {user}");
        }
    }

    #[test]
    fn another_account_is_named_and_never_taken_for_this_one() {
        let off = classify(&windows(false, "PC", "Sofa"), true, &local(), true, true);
        assert!(off.available && !off.enabled && !off.managed && off.other_user.is_none() && off.wake_password);
        // Windows Hello alone concerns Microsoft accounts.
        assert!(!off.hello_only && classify(&windows(false, "", ""), false, &microsoft(), true, false).hello_only);
        let mine = classify(&windows(true, "PC", "Sofa"), true, &local(), false, false);
        assert!(mine.enabled && mine.managed);
        let elsewhere = classify(&windows(true, "PC", "Sofa"), false, &local(), false, false);
        assert!(elsewhere.enabled && !elsewhere.managed);
        let other = classify(&windows(true, "PC", "Guest"), true, &local(), false, false);
        assert!(!other.enabled && !other.managed && other.other_user.as_deref() == Some(r"PC\Guest"));
        let work = Account { domain: "AzureAD".into(), ..local() };
        assert!(!classify(&windows(false, "", ""), false, &work, false, false).available);
    }

    #[test]
    fn a_power_plan_goes_back_exactly_as_it_was() {
        let name = "381b4222-f694-41f0-9685-ff5bb260df2e";
        assert_eq!(scheme_from(name).map(scheme_name).as_deref(), Some(name));
        for wrong in ["", "381b4222", "381b4222-f694-41f0-9685-ff5bb260df2e-1", "381b4222-f694-41f0-9685-ff5bb260dfzz"] {
            assert_eq!(scheme_from(wrong), None, "{wrong}");
        }
        for pair in [(Some(1), Some(1)), (Some(1), None), (None, Some(0)), (None, None)] {
            assert_eq!(wake_from(&wake_text(pair.0, pair.1)), Some(pair));
        }
        assert_eq!(wake_from("1"), None);
    }
}
