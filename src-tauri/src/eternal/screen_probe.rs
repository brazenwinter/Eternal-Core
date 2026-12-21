//! Core 2.1.0: "the white box after a restart" (Vonn's 2.0.0 tour: an empty, white-outlined rounded box at the bottom
//! left of the page, IMG_9411 and IMG_9412). Nothing Core draws matched it, so Core now looks: a few seconds after each
//! start the page logs what it has at the bottom left (src/eternal/shell/whiteBox.ts), and this lists every visible
//! top-level window of any program that covers the bottom-left part of Core's window, front to back (Xbox Game Bar's
//! capture box is the first suspect), with its title, class, program, place and style, into the log. It only reads.
use serde::Serialize;

#[derive(Serialize, Clone, Debug)]
#[serde(rename_all = "camelCase")]
pub struct Seen {
    pub title: String,
    pub class: String,
    pub exe: String,
    pub pid: u32,
    pub left: i32,
    pub top: i32,
    pub right: i32,
    pub bottom: i32,
    pub topmost: bool,
    pub layered: bool,
    pub tool: bool,
    /// 0 is the window in front.
    pub z: u32,
}

#[cfg(windows)]
pub fn windows_over(main: isize) -> Vec<Seen> {
    use windows_sys::Win32::Foundation::{CloseHandle, HWND, LPARAM, RECT};
    use windows_sys::Win32::Graphics::Dwm::{DwmGetWindowAttribute, DWMWA_CLOAKED};
    use windows_sys::Win32::System::Threading::{OpenProcess, QueryFullProcessImageNameW, PROCESS_NAME_WIN32, PROCESS_QUERY_LIMITED_INFORMATION};
    use windows_sys::Win32::UI::WindowsAndMessaging::{EnumWindows, GetClassNameW, GetWindowLongPtrW, GetWindowRect, GetWindowTextW,
        GetWindowThreadProcessId, IsWindowVisible, GWL_EXSTYLE, WS_EX_LAYERED, WS_EX_TOOLWINDOW, WS_EX_TOPMOST};

    struct Search { main: isize, region: RECT, z: u32, found: Vec<Seen> }

    fn exe_of(pid: u32) -> String {
        unsafe {
            let process = OpenProcess(PROCESS_QUERY_LIMITED_INFORMATION, 0, pid);
            if process.is_null() { return String::new(); }
            let mut path = [0u16; 512];
            let mut length = path.len() as u32;
            let named = QueryFullProcessImageNameW(process, PROCESS_NAME_WIN32, path.as_mut_ptr(), &mut length) != 0;
            CloseHandle(process);
            if !named { return String::new(); }
            let full = String::from_utf16_lossy(&path[..length as usize]);
            full.rsplit(['\\', '/']).next().unwrap_or(&full).to_string()
        }
    }

    unsafe extern "system" fn visit(hwnd: HWND, data: LPARAM) -> i32 {
        let search = unsafe { &mut *(data as *mut Search) };
        search.z += 1;
        if hwnd as isize == search.main || unsafe { IsWindowVisible(hwnd) } == 0 { return 1; }
        let mut cloaked = 0u32;
        if unsafe { DwmGetWindowAttribute(hwnd, DWMWA_CLOAKED as u32, (&mut cloaked as *mut u32).cast(), 4) } >= 0 && cloaked != 0 { return 1; }
        let mut rect = RECT { left: 0, top: 0, right: 0, bottom: 0 };
        if unsafe { GetWindowRect(hwnd, &mut rect) } == 0 || rect.right <= rect.left || rect.bottom <= rect.top { return 1; }
        let r = &search.region;
        if rect.right <= r.left || rect.left >= r.right || rect.bottom <= r.top || rect.top >= r.bottom { return 1; }
        let mut text = [0u16; 256];
        let length = unsafe { GetWindowTextW(hwnd, text.as_mut_ptr(), text.len() as i32) }.max(0) as usize;
        let mut class = [0u16; 256];
        let class_length = unsafe { GetClassNameW(hwnd, class.as_mut_ptr(), class.len() as i32) }.max(0) as usize;
        let mut pid = 0u32;
        unsafe { GetWindowThreadProcessId(hwnd, &mut pid) };
        let style = unsafe { GetWindowLongPtrW(hwnd, GWL_EXSTYLE) } as u32;
        search.found.push(Seen {
            title: String::from_utf16_lossy(&text[..length]).chars().take(80).collect(),
            class: String::from_utf16_lossy(&class[..class_length]),
            exe: exe_of(pid), pid,
            left: rect.left, top: rect.top, right: rect.right, bottom: rect.bottom,
            topmost: style & WS_EX_TOPMOST != 0, layered: style & WS_EX_LAYERED != 0, tool: style & WS_EX_TOOLWINDOW != 0,
            z: search.z - 1,
        });
        if search.found.len() >= 16 { 0 } else { 1 }
    }

    let mut core = RECT { left: 0, top: 0, right: 0, bottom: 0 };
    if main == 0 || unsafe { GetWindowRect(main as HWND, &mut core) } == 0 { return Vec::new(); }
    let (width, height) = (core.right - core.left, core.bottom - core.top);
    // The bottom-left part of Core's window, where the box showed: the left third, the lower half.
    let region = RECT { left: core.left, top: core.top + height / 2, right: core.left + width / 3, bottom: core.bottom };
    let mut search = Search { main, region, z: 0, found: Vec::new() };
    unsafe { EnumWindows(Some(visit), &mut search as *mut Search as LPARAM) };
    search.found
}

#[cfg(not(windows))]
pub fn windows_over(_main: isize) -> Vec<Seen> { Vec::new() }

/// Writes the list into Core's log, one line per window, under the reason the page gave.
pub fn log(reason: &str, seen: &[Seen]) {
    if seen.is_empty() {
        crate::log::info(&format!("white box probe ({reason}): no other window over the bottom left of Core"));
        return;
    }
    for window in seen {
        crate::log::info(&format!(
            "white box probe ({reason}): z{} {} [{}] \"{}\" pid {} at {},{} to {},{}{}{}{}",
            window.z, window.exe, window.class, window.title, window.pid, window.left, window.top, window.right, window.bottom,
            if window.topmost { " topmost" } else { "" }, if window.layered { " layered" } else { "" }, if window.tool { " tool" } else { "" },
        ));
    }
}
