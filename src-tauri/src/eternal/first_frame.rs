//! Core 2.1.0: Warp hands over only once the game has drawn (Vonn's 2.0.0 tour video, s13-s17: Red Dead
//! Redemption's own window, still blank, filled the TV in light grey with its - □ × buttons for five seconds).
//!
//! Aster's launch watcher (launch_curtain.rs) reveals the game once its window has filled the screen and held still
//! for a moment. A game can get there before it has drawn anything, and Windows then shows the window's empty
//! background. While Warp is on, the reveal also waits for the first picture: PresentMon's frames for the game's
//! process when its capture is already running (it's never started for this), otherwise a small sample of the
//! window's own picture, read off the window (never the screen, which Warp covers) on a thread of its own so a busy
//! game can't hold the watcher. A window that is one light colour (the empty grey or white) is still blank; a dark
//! one counts as drawn (many games start on black, and a blank black window looks like Warp's own black anyway). The
//! wait never runs past six seconds: a window Core can't read is shown as before.

use std::collections::HashMap;
use std::sync::{Arc, LazyLock, Mutex};
use std::time::{Duration, Instant};

/// The longest the reveal waits for a picture, from the first time it asks about a window.
const PATIENCE: Duration = Duration::from_secs(6);
/// How often the window's picture is sampled while waiting.
const EVERY: Duration = Duration::from_millis(200);

#[derive(Default)]
struct Look {
    first: Option<Instant>,
    sampled: Option<Instant>,
    busy: bool,
    drawn: bool,
    logged: bool,
}

static LOOKS: LazyLock<Mutex<HashMap<isize, Arc<Mutex<Look>>>>> = LazyLock::new(|| Mutex::new(HashMap::new()));

/// Whether the game's window has drawn its first picture (or the wait is over). Never blocks.
pub(crate) fn painted(hwnd: isize, pid: u32) -> bool {
    if !crate::eternal::warp::warp_on() { return true; }
    let look = {
        let Ok(mut looks) = LOOKS.lock() else { return true };
        if looks.len() > 32 { looks.clear(); }
        looks.entry(hwnd).or_default().clone()
    };
    let Ok(mut state) = look.lock() else { return true };
    if state.drawn { return true; }
    let now = Instant::now();
    let first = *state.first.get_or_insert(now);
    if crate::eternal::presentmon::presenting(pid) {
        state.drawn = true;
        crate::log::info(&format!("[core] warp: the game (pid {pid}) is drawing; handing over after {} ms", now.duration_since(first).as_millis()));
        return true;
    }
    if now.duration_since(first) >= PATIENCE {
        state.drawn = true;
        crate::log::info(&format!("[core] warp: no picture read from the game's window (pid {pid}) in {} s; handing over anyway", PATIENCE.as_secs()));
        return true;
    }
    if !state.busy && state.sampled.is_none_or(|at| now.duration_since(at) >= EVERY) {
        state.busy = true;
        state.sampled = Some(now);
        let look = look.clone();
        std::thread::spawn(move || {
            let blank = blank(hwnd);
            if let Ok(mut state) = look.lock() {
                state.busy = false;
                if blank == Some(false) {
                    state.drawn = true;
                    if let Some(first) = state.first {
                        crate::log::info(&format!("[core] warp: the game's window has drawn; handing over after {} ms", first.elapsed().as_millis()));
                    }
                } else if blank == Some(true) && !state.logged {
                    state.logged = true;
                    crate::log::info("[core] warp: the game's window is still blank; Warp stays until it draws");
                }
            }
        });
    }
    false
}

/// Some(true) when the window's picture is one light colour (blank), Some(false) when it shows anything else,
/// None when it couldn't be read.
#[cfg(windows)]
fn blank(hwnd: isize) -> Option<bool> {
    use windows_sys::Win32::Foundation::RECT;
    use windows_sys::Win32::Graphics::Gdi::{CreateCompatibleBitmap, CreateCompatibleDC, DeleteDC, DeleteObject, GetDC, GetPixel,
        ReleaseDC, SelectObject, CLR_INVALID, HDC};
    use windows_sys::Win32::UI::WindowsAndMessaging::{GetClientRect, IsWindow};
    // PrintWindow is in the XPS bindings, which Core doesn't otherwise need (as launch_curtain/presentation/bench.rs).
    #[link(name = "user32")]
    extern "system" { fn PrintWindow(window: windows_sys::Win32::Foundation::HWND, dc: HDC, flags: u32) -> i32; }
    const PW_CLIENTONLY: u32 = 1;
    const PW_RENDERFULLCONTENT: u32 = 2;
    unsafe {
        let window = hwnd as windows_sys::Win32::Foundation::HWND;
        if IsWindow(window) == 0 { return None; }
        let mut rect: RECT = std::mem::zeroed();
        if GetClientRect(window, &mut rect) == 0 { return None; }
        let (width, height) = (rect.right - rect.left, rect.bottom - rect.top);
        if width < 64 || height < 64 { return None; }
        let screen = GetDC(std::ptr::null_mut());
        if screen.is_null() { return None; }
        let copy = CreateCompatibleDC(screen);
        let bitmap = CreateCompatibleBitmap(screen, width, height);
        ReleaseDC(std::ptr::null_mut(), screen);
        let mut result = None;
        if !copy.is_null() && !bitmap.is_null() {
            let old = SelectObject(copy, bitmap);
            if !old.is_null() {
                if PrintWindow(window, copy, PW_CLIENTONLY | PW_RENDERFULLCONTENT) != 0 {
                    let mut pixels = Vec::with_capacity(49);
                    for row in 1..=7 {
                        for column in 1..=7 {
                            let colour = GetPixel(copy, width * column / 8, height * row / 8);
                            if colour != CLR_INVALID { pixels.push(colour); }
                        }
                    }
                    result = judge(&pixels);
                }
                SelectObject(copy, old);
            }
        }
        if !copy.is_null() { DeleteDC(copy); }
        if !bitmap.is_null() { DeleteObject(bitmap); }
        result
    }
}
#[cfg(not(windows))]
fn blank(_hwnd: isize) -> Option<bool> { None }

/// One light colour across the window is blank; anything else (a picture, or dark) has drawn.
#[cfg_attr(not(windows), allow(dead_code))]
fn judge(pixels: &[u32]) -> Option<bool> {
    if pixels.len() < 16 { return None; }
    let channel = |colour: u32, shift: u32| ((colour >> shift) & 0xFF) as i32;
    let spread = (0..3).map(|i| {
        let values = pixels.iter().map(|colour| channel(*colour, i * 8));
        let (low, high) = values.fold((255, 0), |(low, high), value| (low.min(value), high.max(value)));
        high - low
    }).max().unwrap_or(0);
    let light = pixels.iter().map(|colour| (channel(*colour, 0) + channel(*colour, 8) + channel(*colour, 16)) / 3).min().unwrap_or(0) >= 48;
    Some(spread <= 12 && light)
}

#[cfg(test)]
mod tests {
    use super::judge;

    #[test]
    fn a_light_flat_window_is_blank_and_anything_else_has_drawn() {
        assert_eq!(judge(&[0x00F0F0F0; 49]), Some(true));
        assert_eq!(judge(&[0x00C8C8C8; 49]), Some(true));
        assert_eq!(judge(&[0; 49]), Some(false));
        let mut picture = vec![0x00F0F0F0; 49];
        picture[20] = 0x00203040;
        assert_eq!(judge(&picture), Some(false));
        assert_eq!(judge(&[0x00F0F0F0; 4]), None);
    }
}
