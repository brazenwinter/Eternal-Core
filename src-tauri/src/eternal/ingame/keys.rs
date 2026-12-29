//! Core 3.0.0: keys pressed in the game in front for the stick shortcuts, and RetroArch's command port.
//! Every key carries Core's own input mark (steam_echo.rs) so Core's Steam Controller filter lets it through.
//! Core never brings a window forward to press a key: the game must already be in front.

/// Whether a process runs as administrator while Core doesn't: Windows then drops Core's key presses in it.
/// None when Windows won't say.
#[cfg(windows)]
pub fn elevated_above_core(pid: u32) -> Option<bool> {
    use windows_sys::Win32::Foundation::{CloseHandle, HANDLE};
    use windows_sys::Win32::Security::{GetTokenInformation, TokenElevation, TOKEN_ELEVATION, TOKEN_QUERY};
    use windows_sys::Win32::System::Threading::{GetCurrentProcess, OpenProcess, OpenProcessToken, PROCESS_QUERY_LIMITED_INFORMATION};
    let elevated = |process: HANDLE, own: bool| unsafe {
        if process.is_null() { return None; }
        let mut token: HANDLE = std::ptr::null_mut();
        let opened = OpenProcessToken(process, TOKEN_QUERY, &mut token) != 0;
        if !own { CloseHandle(process); }
        if !opened { return None; }
        let mut elevation = TOKEN_ELEVATION { TokenIsElevated: 0 };
        let mut size = 0u32;
        let ok = GetTokenInformation(token, TokenElevation, (&mut elevation as *mut TOKEN_ELEVATION).cast(),
            std::mem::size_of::<TOKEN_ELEVATION>() as u32, &mut size) != 0;
        CloseHandle(token);
        ok.then_some(elevation.TokenIsElevated != 0)
    };
    let core = elevated(unsafe { GetCurrentProcess() }, true).unwrap_or(false);
    if core { return Some(false); }
    // 3.4.0 (N1436): a normal Core is usually refused a look at an administrator program's token at all; that refusal is
    // itself the answer (3.3.0 read it as "not administrator", sent the key Windows then dropped, and said "Saved").
    use windows_sys::Win32::Foundation::{GetLastError, ERROR_ACCESS_DENIED};
    unsafe {
        let process = OpenProcess(PROCESS_QUERY_LIMITED_INFORMATION, 0, pid);
        if process.is_null() { return (GetLastError() == ERROR_ACCESS_DENIED).then_some(true); }
        let mut token: HANDLE = std::ptr::null_mut();
        if OpenProcessToken(process, TOKEN_QUERY, &mut token) == 0 {
            let denied = GetLastError() == ERROR_ACCESS_DENIED;
            CloseHandle(process);
            return denied.then_some(true);
        }
        CloseHandle(process);
        let mut elevation = TOKEN_ELEVATION { TokenIsElevated: 0 };
        let mut size = 0u32;
        let ok = GetTokenInformation(token, TokenElevation, (&mut elevation as *mut TOKEN_ELEVATION).cast(),
            std::mem::size_of::<TOKEN_ELEVATION>() as u32, &mut size) != 0;
        CloseHandle(token);
        ok.then_some(elevation.TokenIsElevated != 0)
    }
}
#[cfg(not(windows))]
pub fn elevated_above_core(_pid: u32) -> Option<bool> { Some(false) }

/// One key down or up, by scan code (emulators read scan codes), with Core's mark.
#[cfg(windows)]
pub fn key(vk: u16, down: bool) -> bool {
    use windows_sys::Win32::UI::Input::KeyboardAndMouse::{MapVirtualKeyW, SendInput, INPUT, INPUT_0, INPUT_KEYBOARD, KEYBDINPUT,
        KEYEVENTF_KEYUP, KEYEVENTF_SCANCODE, MAPVK_VK_TO_VSC};
    let scan = unsafe { MapVirtualKeyW(u32::from(vk), MAPVK_VK_TO_VSC) } as u16;
    let mut flags = if scan != 0 { KEYEVENTF_SCANCODE } else { 0 };
    if !down { flags |= KEYEVENTF_KEYUP; }
    let input = INPUT { r#type: INPUT_KEYBOARD, Anonymous: INPUT_0 { ki: KEYBDINPUT {
        wVk: if scan != 0 { 0 } else { vk }, wScan: scan, dwFlags: flags, time: 0, dwExtraInfo: crate::eternal::steam_echo::CORE_INPUT_MARK,
    } } };
    unsafe { SendInput(1, &input, std::mem::size_of::<INPUT>() as i32) == 1 }
}
#[cfg(not(windows))]
pub fn key(_vk: u16, _down: bool) -> bool { false }

const SHIFT: u16 = 0xA0;
const CONTROL: u16 = 0xA2;

/// A tap, held for a few frames as a person presses (emulators read keys once a frame), with Shift and/or Ctrl
/// (emulators::SHIFT, emulators::CTRL) held around it. Modifiers always come back up, even if the key failed.
pub fn tap(vk: u16, mods: u8) -> bool {
    let shift = mods & super::emulators::SHIFT != 0;
    let ctrl = mods & super::emulators::CTRL != 0;
    let mut ok = true;
    if ctrl { ok &= key(CONTROL, true); }
    if shift { ok &= key(SHIFT, true); }
    let down = ok && key(vk, true);
    std::thread::sleep(std::time::Duration::from_millis(90));
    let up = !down || key(vk, false);
    if shift { key(SHIFT, false); }
    if ctrl { key(CONTROL, false); }
    down && up
}

/// Keys tapped one after the other, a short pause between (MAME's slot prompt opens after its first key).
pub fn sequence(keys: &[(u16, u8)]) -> bool {
    let mut all = true;
    for (index, (vk, mods)) in keys.iter().enumerate() {
        if index > 0 { std::thread::sleep(std::time::Duration::from_millis(150)); }
        all &= tap(*vk, *mods);
        if !all { break; }
    }
    all
}

/// RetroArch answers GET_STATUS on its command port when its network commands are on and a game is loaded.
pub fn retroarch_listening() -> bool {
    use std::net::UdpSocket;
    use std::time::Duration;
    let Ok(socket) = UdpSocket::bind("127.0.0.1:0") else { return false };
    let _ = socket.set_read_timeout(Some(Duration::from_millis(250)));
    if socket.send_to(b"GET_STATUS", "127.0.0.1:55355").is_err() { return false; }
    let mut buffer = [0u8; 256];
    let Ok((size, _)) = socket.recv_from(&mut buffer) else { return false };
    let answer = String::from_utf8_lossy(&buffer[..size]);
    answer.starts_with("GET_STATUS") && !answer.contains("CONTENTLESS")
}

pub fn retroarch(command: &str) -> bool {
    std::net::UdpSocket::bind("127.0.0.1:0").and_then(|socket| socket.send_to(command.as_bytes(), "127.0.0.1:55355")).is_ok()
}
