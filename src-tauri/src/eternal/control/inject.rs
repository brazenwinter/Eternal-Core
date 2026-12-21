//! Keys and the mouse for bindings that aren't the Xbox pad: Windows' SendInput, keys by scan code so games
//! that read the keyboard directly see them too. Only changes are sent; everything held is let go when the
//! game leaves the front or the session ends.

use std::collections::BTreeSet;

#[derive(Default)]
pub struct Injector {
    keys: BTreeSet<u16>,
    buttons: u8,
    /// Fractions of a pixel carried to the next loop.
    carry: (f32, f32),
}

impl Injector {
    pub fn apply(&mut self, keys: &BTreeSet<u16>, buttons: u8, mouse: (f32, f32), wheel: i32) {
        let up: Vec<u16> = self.keys.difference(keys).copied().collect();
        let down: Vec<u16> = keys.difference(&self.keys).copied().collect();
        for vk in up { key(vk, false); }
        for vk in down { key(vk, true); }
        self.keys = keys.clone();
        for (bit, which) in [(1u8, 0), (2, 1), (4, 2), (8, 3), (16, 4)] {
            if (buttons & bit) != (self.buttons & bit) { mouse_button(which, buttons & bit != 0); }
        }
        self.buttons = buttons;
        let x = mouse.0 + self.carry.0;
        let y = mouse.1 + self.carry.1;
        let (dx, dy) = (x.trunc(), y.trunc());
        self.carry = (x - dx, y - dy);
        if dx != 0.0 || dy != 0.0 { mouse_move(dx as i32, dy as i32); }
        if wheel != 0 { mouse_wheel(wheel); }
    }

    /// Lets go of every key and button this injector holds.
    pub fn release(&mut self) {
        self.apply(&BTreeSet::new(), 0, (0.0, 0.0), 0);
        self.carry = (0.0, 0.0);
    }
}

impl Drop for Injector {
    fn drop(&mut self) { self.release(); }
}

#[cfg(windows)]
mod native {
    use windows_sys::Win32::UI::Input::KeyboardAndMouse::{
        MapVirtualKeyW, SendInput, INPUT, INPUT_0, INPUT_KEYBOARD, INPUT_MOUSE, KEYBDINPUT, KEYEVENTF_EXTENDEDKEY,
        KEYEVENTF_KEYUP, KEYEVENTF_SCANCODE, MAPVK_VK_TO_VSC, MOUSEEVENTF_LEFTDOWN, MOUSEEVENTF_LEFTUP, MOUSEEVENTF_MIDDLEDOWN,
        MOUSEEVENTF_MIDDLEUP, MOUSEEVENTF_MOVE, MOUSEEVENTF_RIGHTDOWN, MOUSEEVENTF_RIGHTUP, MOUSEEVENTF_WHEEL, MOUSEEVENTF_XDOWN,
        MOUSEEVENTF_XUP, MOUSEINPUT,
    };

    fn send(input: INPUT) { unsafe { SendInput(1, &input, std::mem::size_of::<INPUT>() as i32); } }

    /// Keys whose scan code needs the extended flag (arrows, Insert/Delete/Home/End/Page, right Ctrl/Alt, Windows).
    fn extended(vk: u16) -> bool { matches!(vk, 0x21..=0x28 | 0x2D | 0x2E | 0x5B | 0x5C | 0xA3 | 0xA5 | 0x6F | 0x90) }

    pub fn key(vk: u16, down: bool) {
        let scan = unsafe { MapVirtualKeyW(u32::from(vk), MAPVK_VK_TO_VSC) } as u16;
        let mut flags = if scan != 0 { KEYEVENTF_SCANCODE } else { 0 };
        if extended(vk) { flags |= KEYEVENTF_EXTENDEDKEY; }
        if !down { flags |= KEYEVENTF_KEYUP; }
        send(INPUT { r#type: INPUT_KEYBOARD, Anonymous: INPUT_0 { ki: KEYBDINPUT { wVk: if scan != 0 { 0 } else { vk }, wScan: scan, dwFlags: flags, time: 0, dwExtraInfo: 0 } } });
    }

    fn mouse(flags: u32, dx: i32, dy: i32, data: i32) {
        send(INPUT { r#type: INPUT_MOUSE, Anonymous: INPUT_0 { mi: MOUSEINPUT { dx, dy, mouseData: data as u32, dwFlags: flags, time: 0, dwExtraInfo: 0 } } });
    }

    pub fn mouse_button(which: u8, down: bool) {
        let (flags, data) = match (which, down) {
            (0, true) => (MOUSEEVENTF_LEFTDOWN, 0), (0, false) => (MOUSEEVENTF_LEFTUP, 0),
            (1, true) => (MOUSEEVENTF_RIGHTDOWN, 0), (1, false) => (MOUSEEVENTF_RIGHTUP, 0),
            (2, true) => (MOUSEEVENTF_MIDDLEDOWN, 0), (2, false) => (MOUSEEVENTF_MIDDLEUP, 0),
            (3, true) => (MOUSEEVENTF_XDOWN, 1), (3, false) => (MOUSEEVENTF_XUP, 1),
            (_, true) => (MOUSEEVENTF_XDOWN, 2), (_, false) => (MOUSEEVENTF_XUP, 2),
        };
        mouse(flags, 0, 0, data);
    }

    pub fn mouse_move(dx: i32, dy: i32) { mouse(MOUSEEVENTF_MOVE, dx, dy, 0); }
    pub fn mouse_wheel(notches: i32) { mouse(MOUSEEVENTF_WHEEL, 0, 0, notches * 120); }
}

#[cfg(windows)]
use native::{key, mouse_button, mouse_move, mouse_wheel};

#[cfg(not(windows))]
fn key(_vk: u16, _down: bool) {}
#[cfg(not(windows))]
fn mouse_button(_which: u8, _down: bool) {}
#[cfg(not(windows))]
fn mouse_move(_dx: i32, _dy: i32) {}
#[cfg(not(windows))]
fn mouse_wheel(_notches: i32) {}
