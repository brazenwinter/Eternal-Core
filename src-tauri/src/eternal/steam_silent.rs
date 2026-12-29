#![cfg_attr(not(windows), allow(dead_code))]
//! Core 2.2.0 (his rule, 21 Dec: "Steam should be in silent mode.it should almost never come forward and all of its
//! processes should work in the background"). Steam stays in the tray unless the player pressed something that says it
//! will bring Steam up.
//!
//! - A window event hook (not a poll) sees each Steam window the moment Windows shows it. Steam's main window ("Steam")
//!   over Core's own screen, and while Core drives a download, Steam's Install window for that game and its sign-in
//!   window, are hidden at once when nobody asked for them; Core comes back to the front if it was in front. Every other Steam window (a game's
//!   launch questions, Big Picture, the Properties dialog) is left alone.
//! - Asked: a steam:// link Core opens for a press (Open Steam, Manage in Steam, Uninstall, A on "Steam needs you")
//!   lets Steam's windows show for a short while. When Steam isn't running, such a link starts Steam with `-silent`
//!   (all but steam://open/…, which asks for a window), so starting Steam never brings its Library up.
//! - The windows Core hid are remembered, so A on "Steam needs you" brings exactly those back.
//! - Core 3.2.0 (3.1.0 tour, P4: "Still getting steam notifications"): stray Steam pop-ups are hidden as they show, wherever
//!   they show: Steam's notification toasts (its new client names those windows "notificationtoasts…") and its Special
//!   Offers / news pop-ups. A game's launch questions, CD key and product activation windows and any agreement are never
//!   hidden, whatever else their title says. Each kind is logged once a run.

use std::sync::atomic::{AtomicU32, AtomicU64, Ordering};
use std::sync::{Mutex, OnceLock};
use std::time::{Duration, SystemTime, UNIX_EPOCH};

/// How long Steam's windows may show after a press that asked for Steam.
const ASKED_FOR: Duration = Duration::from_secs(90);

static APP: OnceLock<tauri::AppHandle> = OnceLock::new();
/// Until when (ms since 1970) Steam's windows may show: the player asked for Steam.
static ASKED_UNTIL: AtomicU64 = AtomicU64::new(0);
/// The last window in front that wasn't Steam's: its process.
static LAST_FRONT: AtomicU32 = AtomicU32::new(0);

/// A download Core drives: Steam's windows for it are kept out of sight while it runs.
#[derive(Clone)]
struct Install { appid: u32, name: String }
static INSTALLS: Mutex<Vec<Install>> = Mutex::new(Vec::new());

/// What a hidden window was, for A on "Steam needs you".
#[derive(Clone, Copy, PartialEq, Debug)]
pub enum Kind { Main, Install(u32), SignIn, Toast, Popup }
static HIDDEN: Mutex<Vec<(Kind, usize)>> = Mutex::new(Vec::new());

fn now_ms() -> u64 { SystemTime::now().duration_since(UNIX_EPOCH).map(|d| d.as_millis() as u64).unwrap_or(0) }

/// The player pressed something that brings Steam up: its windows may show for a while.
pub fn asked() {
    ASKED_UNTIL.store(now_ms() + ASKED_FOR.as_millis() as u64, Ordering::Relaxed);
}

fn is_asked() -> bool { now_ms() < ASKED_UNTIL.load(Ordering::Relaxed) }

/// Keeps Steam's windows for this download out of sight until the returned guard goes (or `release`).
pub struct Watch(u32);
impl Drop for Watch {
    fn drop(&mut self) { release(self.0); }
}

pub fn watch_install(appid: u32, name: &str) -> Watch {
    if let Ok(mut list) = INSTALLS.lock() {
        list.retain(|install| install.appid != appid);
        list.push(Install { appid, name: name.trim().to_lowercase() });
    }
    #[cfg(windows)]
    hook::sweep();
    Watch(appid)
}

/// Core 3.2.0: a download Core drives is under way (steam_quiet.rs never restarts Steam then).
pub fn driving_install() -> bool { INSTALLS.lock().map(|list| !list.is_empty()).unwrap_or(false) }

static POPUPS: AtomicU32 = AtomicU32::new(0);
/// Core 3.2.0: how many stray Steam pop-ups were hidden this run (the self-check's line).
pub fn popups_hidden() -> u32 { POPUPS.load(Ordering::Relaxed) }

/// Steam's windows for this download may show again (the player's press, or Core stopped following it).
pub fn release(appid: u32) {
    if let Ok(mut list) = INSTALLS.lock() { list.retain(|install| install.appid != appid); }
}

/// Core 3.2.0 (P4): Steam pop-ups Core hides wherever they show (no download needed). None for every other title.
/// Never: a game's launch questions, keys, product activation, agreements (his rule: those come through).
const KEEP: [&str; 10] = ["agreement", "eula", "license", "licence", "cd key", "cd-key", "product code", "activate", "launch", "terms"];

fn stray(title: &str) -> Option<Kind> {
    if KEEP.iter().any(|word| title.contains(word)) { return None; }
    if title.starts_with("notificationtoast") || title.contains("notification toast") { return Some(Kind::Toast); }
    if ["special offers", "steam - news", "what's new on steam"].iter().any(|words| title == *words || title.starts_with(words)) { return Some(Kind::Popup); }
    None
}

/// What a Steam window is, from its title, or None for one Core leaves alone. `installs`: the downloads Core drives.
fn classify(title: &str, owned: bool, installs: &[(u32, String)]) -> Option<Kind> {
    let title = title.trim().to_lowercase();
    if title.is_empty() { return None; }
    // Core 3.4.0: checked first, so a "<game> - License Agreement" or "- Launch Options" window stays up while Core drives
    // that game's download too (the game's name in the title used to make it an install window).
    if KEEP.iter().any(|word| title.contains(word)) { return None; }
    if let Some(kind) = stray(&title) { return Some(kind); }
    // Steam titles its main window "Steam" in every language.
    if title == "steam" { return (!owned).then_some(Kind::Main); }
    if installs.is_empty() { return None; }
    // «Install - <game>»; another language keeps the game's name in it.
    if let Some((appid, _)) = installs.iter().find(|(_, name)| !name.is_empty() && title.contains(name.as_str())) {
        return Some(Kind::Install(*appid));
    }
    if title.starts_with("install") { return installs.first().map(|(appid, _)| Kind::Install(*appid)); }
    if ["sign in", "sign-in", "log in", "login"].iter().any(|words| title.contains(words)) { return Some(Kind::SignIn); }
    None
}

/// Starts the watch once, when Core starts.
pub fn start(app: &tauri::AppHandle) {
    if APP.set(app.clone()).is_err() { return; }
    #[cfg(windows)]
    hook::start();
}

/// Core opens a steam:// link for a press. Marks Steam as asked for, and when Steam isn't running starts it with
/// `-silent` and the link (true: done here). Other links: false, untouched.
pub fn opened(uri: &str) -> Result<bool, String> {
    let lower = uri.trim().to_ascii_lowercase();
    if !lower.starts_with("steam:") { return Ok(false); }
    asked();
    if super::procs::running("steam.exe") { return Ok(false); }
    // Core 3.4.0 (code check N0240): a closed Steam isn't started (by this or by the link) while a move or an update that
    // needs it closed is going in.
    #[cfg(windows)]
    let _permit = crate::aurelia_library::start_permit_now()?;
    if lower.starts_with("steam://open/") { return Ok(false); }
    let Some(client) = crate::library::steam::steam_client() else { return Ok(false) };
    std::process::Command::new(client).args(["-silent", uri.trim()]).spawn()
        .map_err(|error| format!("Couldn't start Steam: {error}"))?;
    crate::log::info("steam: started in the background for a link Core opened");
    Ok(true)
}

/// A on "Steam needs you": the windows Core hid for this download (or Steam's sign-in, or its main window) come
/// back in front. Answers how many came back.
pub fn bring_back(appid: u32) -> usize {
    asked();
    release(appid);
    show_hidden(appid)
}

#[cfg(windows)]
fn show_hidden(appid: u32) -> usize { hook::show(appid) }
#[cfg(not(windows))]
fn show_hidden(_appid: u32) -> usize { 0 }

#[cfg(windows)]
mod hook {
    use super::*;
    use windows_sys::Win32::Foundation::HWND;
    use windows_sys::Win32::UI::Accessibility::{SetWinEventHook, HWINEVENTHOOK};
    use windows_sys::Win32::UI::WindowsAndMessaging::{AllowSetForegroundWindow, EnumWindows, GetAncestor, GetMessageW,
        GetWindow, GetWindowTextW, GetWindowThreadProcessId, IsWindow, IsWindowVisible, SetForegroundWindow, ShowWindowAsync,
        ASFW_ANY, EVENT_OBJECT_NAMECHANGE, EVENT_OBJECT_SHOW, EVENT_SYSTEM_FOREGROUND, GA_ROOT, GW_OWNER, MSG, SW_HIDE, SW_SHOW,
        WINEVENT_OUTOFCONTEXT, WINEVENT_SKIPOWNPROCESS};

    /// Whether each process seen is Steam's (steam.exe or steamwebhelper.exe); kept small.
    static STEAM: Mutex<Vec<(u32, bool)>> = Mutex::new(Vec::new());

    fn is_steam(pid: u32) -> bool {
        if pid == 0 || pid == std::process::id() { return false; }
        if let Some(known) = STEAM.lock().ok().and_then(|list| list.iter().find(|(id, _)| *id == pid).map(|(_, steam)| *steam)) {
            return known;
        }
        let steam = crate::launcher::exe_of(pid).is_some_and(|exe| {
            let name = crate::launcher::file_name(&exe).to_ascii_lowercase();
            name == "steam.exe" || name == "steamwebhelper.exe"
        });
        if let Ok(mut list) = STEAM.lock() {
            if list.len() > 256 { list.drain(..128); }
            list.push((pid, steam));
        }
        steam
    }

    fn title(hwnd: HWND) -> String {
        let mut text = [0u16; 256];
        let length = unsafe { GetWindowTextW(hwnd, text.as_mut_ptr(), text.len() as i32) };
        if length <= 0 { return String::new(); }
        String::from_utf16_lossy(&text[..length as usize])
    }

    fn owner_pid(hwnd: HWND) -> u32 {
        let mut pid = 0u32;
        unsafe { GetWindowThreadProcessId(hwnd, &mut pid) };
        pid
    }

    fn installs() -> Vec<(u32, String)> {
        INSTALLS.lock().map(|list| list.iter().map(|install| (install.appid, install.name.clone())).collect()).unwrap_or_default()
    }

    /// Steam windows that showed while Steam was asked for (cleared when another program takes the front).
    static ALLOWED: Mutex<Vec<usize>> = Mutex::new(Vec::new());

    /// One Steam window that has just shown (or changed its title while showing).
    fn consider(hwnd: HWND) {
        if hwnd.is_null() || unsafe { IsWindowVisible(hwnd) } == 0 || unsafe { GetAncestor(hwnd, GA_ROOT) } != hwnd { return; }
        let pid = owner_pid(hwnd);
        if is_asked() {
            // Core 3.4.0 (code check N0238): a Steam window shown while he asked for Steam stays his until another
            // program comes to the front, however long he browses.
            if is_steam(pid) { if let Ok(mut allowed) = ALLOWED.lock() { if !allowed.contains(&(hwnd as usize)) { allowed.push(hwnd as usize); } } }
            return;
        }
        if !is_steam(pid) { return; }
        if ALLOWED.lock().is_ok_and(|allowed| allowed.contains(&(hwnd as usize))) { return; }
        let owned = !unsafe { GetWindow(hwnd, GW_OWNER) }.is_null();
        let Some(kind) = classify(&title(hwnd), owned, &installs()) else { return };
        let core_in_front = LAST_FRONT.load(Ordering::Relaxed) == std::process::id();
        // Steam's main window is hidden only over Core's own screen: on the desktop it's the player's (the tray icon).
        if kind == Kind::Main && !core_in_front { return; }
        if unsafe { ShowWindowAsync(hwnd, SW_HIDE) } == 0 { return; }
        let fresh = HIDDEN.lock().map(|mut list| {
            list.retain(|(_, window)| unsafe { IsWindow(*window as HWND) } != 0);
            let fresh = !list.iter().any(|(_, window)| *window == hwnd as usize);
            if fresh { list.push((kind, hwnd as usize)); }
            fresh
        }).unwrap_or(false);
        if matches!(kind, Kind::Toast | Kind::Popup) {
            // Logged once per kind a run; counted for the self-check.
            static SAID: Mutex<Vec<String>> = Mutex::new(Vec::new());
            if fresh { POPUPS.fetch_add(1, Ordering::Relaxed); }
            let first = SAID.lock().map(|mut said| { let key = format!("{kind:?}"); let new = !said.contains(&key); if new { said.push(key); } new }).unwrap_or(false);
            if first { crate::log::info(&format!("[core:steam-quiet] a Steam {} kept out of sight (nobody asked for it; logged once a run)",
                if kind == Kind::Toast { "notification toast" } else { "pop-up" })); }
        } else if fresh { crate::log::info(&format!("steam: {kind:?} window kept out of sight (nobody asked for it)")); }
        // Core was in front before Steam took it: Core comes back. A game in front stays where it is. A toast takes no focus.
        if core_in_front && kind != Kind::Toast {
            if let Some(app) = APP.get() {
                let app = app.clone();
                std::thread::spawn(move || {
                    std::thread::sleep(Duration::from_millis(60));
                    crate::launcher::to_front(&app);
                });
            }
        }
    }

    unsafe extern "system" fn event(_hook: HWINEVENTHOOK, event: u32, hwnd: HWND, object: i32, child: i32, _thread: u32, _time: u32) {
        if event == EVENT_SYSTEM_FOREGROUND {
            let pid = owner_pid(hwnd);
            if pid != 0 && !is_steam(pid) {
                LAST_FRONT.store(pid, Ordering::Relaxed);
                if let Ok(mut allowed) = ALLOWED.lock() { allowed.clear(); }
            }
            return;
        }
        if object != 0 || child != 0 { return; }
        consider(hwnd);
    }

    pub fn start() {
        LAST_FRONT.store(std::process::id(), Ordering::Relaxed);
        let _ = std::thread::Builder::new().name("Core silent Steam".into()).spawn(|| unsafe {
            // Steam's windows only (Core's own are skipped); each report arrives as a message to this thread.
            let flags = WINEVENT_OUTOFCONTEXT | WINEVENT_SKIPOWNPROCESS;
            let hooks = [
                SetWinEventHook(EVENT_OBJECT_SHOW, EVENT_OBJECT_SHOW, std::ptr::null_mut(), Some(event), 0, 0, flags),
                SetWinEventHook(EVENT_OBJECT_NAMECHANGE, EVENT_OBJECT_NAMECHANGE, std::ptr::null_mut(), Some(event), 0, 0, flags),
                SetWinEventHook(EVENT_SYSTEM_FOREGROUND, EVENT_SYSTEM_FOREGROUND, std::ptr::null_mut(), Some(event), 0, 0, WINEVENT_OUTOFCONTEXT),
            ];
            if hooks[..2].iter().all(|hook| hook.is_null()) {
                return crate::log::warn("steam: windows not watched (the hook couldn't be set)");
            }
            crate::log::info("steam: silent watch on");
            let mut msg: MSG = std::mem::zeroed();
            while GetMessageW(&mut msg, std::ptr::null_mut(), 0, 0) > 0 {}
        });
    }

    unsafe extern "system" fn visit(hwnd: HWND, found: isize) -> i32 {
        unsafe { (*(found as *mut Vec<usize>)).push(hwnd as usize) };
        1
    }

    fn top_windows() -> Vec<usize> {
        let mut found: Vec<usize> = Vec::new();
        unsafe { EnumWindows(Some(visit), &mut found as *mut Vec<usize> as isize) };
        found
    }

    /// Windows already showing when a download starts (the event came before Core watched).
    pub fn sweep() {
        std::thread::spawn(|| for window in top_windows() { consider(window as HWND); });
    }

    pub fn show(appid: u32) -> usize {
        let mut windows: Vec<usize> = HIDDEN.lock().map(|mut list| {
            let mine: Vec<usize> = list.iter().filter(|(kind, _)| matches!(kind, Kind::Install(id) if *id == appid) || *kind == Kind::SignIn)
                .map(|(_, window)| *window).collect();
            list.retain(|(_, window)| !mine.contains(window));
            mine
        }).unwrap_or_default();
        windows.retain(|window| unsafe { IsWindow(*window as HWND) } != 0);
        unsafe { AllowSetForegroundWindow(ASFW_ANY) };
        for &window in &windows {
            let window = window as HWND;
            unsafe { ShowWindowAsync(window, SW_SHOW); SetForegroundWindow(window); }
        }
        windows.len()
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn only_steams_own_unasked_windows_are_hidden() {
        let none: Vec<(u32, String)> = Vec::new();
        assert_eq!(classify("Steam", false, &none), Some(Kind::Main));
        // An owned "Steam" popup (a game's launch question) is left alone.
        assert_eq!(classify("Steam", true, &none), None);
        // Without a download of Core's, Install and sign-in windows are the player's.
        assert_eq!(classify("Install - Portal 2", false, &none), None);
        assert_eq!(classify("Sign in to Steam", false, &none), None);
        assert_eq!(classify("Steam Big Picture Mode", false, &none), None);
        let driving = vec![(620, "portal 2".to_owned())];
        assert_eq!(classify("Install - Portal 2", false, &driving), Some(Kind::Install(620)));
        assert_eq!(classify("Installieren – Portal 2", false, &driving), Some(Kind::Install(620)));
        assert_eq!(classify("Sign in to Steam", false, &driving), Some(Kind::SignIn));
        assert_eq!(classify("Properties", false, &driving), None);
    }

    #[test]
    fn stray_popups_are_hidden_but_launch_questions_keys_and_agreements_come_through() {
        let none: Vec<(u32, String)> = Vec::new();
        assert_eq!(classify("notificationtoasts_21_desktop", false, &none), Some(Kind::Toast));
        assert_eq!(classify("notificationtoasts_21_desktop", true, &none), Some(Kind::Toast));
        assert_eq!(classify("Special Offers", false, &none), Some(Kind::Popup));
        assert_eq!(classify("Steam - News", false, &none), Some(Kind::Popup));
        assert_eq!(classify("Steam Subscriber Agreement", false, &none), None);
        assert_eq!(classify("Product Activation", false, &none), None);
        assert_eq!(classify("CD Key", false, &none), None);
        assert_eq!(classify("Portal 2 - Launch Options", false, &none), None);
        assert_eq!(classify("Steam - Choose launch option", true, &none), None);
        // Core 3.4.0: also while Core drives that game's download.
        let portal = vec![(620u32, "portal 2".to_owned())];
        assert_eq!(classify("Portal 2 - License Agreement", false, &portal), None);
        assert_eq!(classify("Portal 2 - Launch Options", false, &portal), None);
        assert_eq!(classify("Install - Portal 2", false, &portal), Some(Kind::Install(620)));
        assert!(!driving_install() || INSTALLS.lock().is_ok());
    }

    #[test]
    fn a_press_lets_steam_show() {
        assert!(!opened("https://example.com").unwrap());
        assert!(!opened("steam://open/main").unwrap());
        assert!(is_asked());
    }
}
