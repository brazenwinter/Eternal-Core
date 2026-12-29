//! A program's own menu, drawn at one size.
//!
//! Some games open with a small menu of their own (Play, Settings, Exit) painted at a fixed size. Made as large as
//! the screen, its window gets the room but not the picture: the menu stays in the corner, and what it had drawn
//! before stays where it was. Marvel's Spider-Man: Miles Morales, 28 Dec: the same menu twice on Andrea's TV.
//! The rule goes by what the window shows, never by the program's name: it is compared before and after the change,
//! and only a picture that has not followed its window counts as one of these menus.
//!
//! `PW_RENDERFULLCONTENT` gives what is really on screen, for a painted window and for Direct3D alike (tried that
//! day: `BitBlt` and the plain `PrintWindow` give black, or an old picture under a running game). It waits for the
//! window to answer, so it runs on a thread of its own, and a window that doesn't answer in time isn't judged.

use std::{sync::{atomic::{AtomicUsize, Ordering}, mpsc}, time::Duration};
use windows_sys::Win32::{
    Foundation::{HWND, POINT, RECT},
    Graphics::Gdi::{BITMAPINFO, BITMAPINFOHEADER, ClientToScreen, CreateCompatibleDC, CreateDIBSection, DeleteDC, DeleteObject,
        DIB_RGB_COLORS, GdiFlush, HDC, SelectObject},
    UI::{HiDpi::{SetThreadDpiAwarenessContext, DPI_AWARENESS_CONTEXT_PER_MONITOR_AWARE_V2},
        WindowsAndMessaging::{GetClientRect, GetWindowRect, IsHungAppWindow, IsWindowVisible}},
};

#[link(name = "user32")]
unsafe extern "system" { fn PrintWindow(window: HWND, into: HDC, flags: u32) -> i32; }
const RENDER_FULL_CONTENT: u32 = 2;

/// One point in this many, each way, is enough to tell two pictures apart.
const STEP: i32 = 4;
/// Looks still waiting for an answer: a game that is loading never piles up threads.
static WAITING: AtomicUsize = AtomicUsize::new(0);

/// What a window shows inside its frame, thinned.
#[derive(Clone)]
pub(crate) struct Shot { pub(crate) width: i32, pub(crate) height: i32, columns: usize, points: Vec<u32> }

/// Where the window was, its frame included, seen from the inside of the window as it is now.
pub(crate) type Place = [i32; 4];

#[derive(Clone, Copy, PartialEq, Eq, Debug)]
pub(crate) enum Verdict {
    /// The same picture, no larger, and nothing drawn around it.
    Unchanged,
    /// One colour: nothing to judge yet.
    Empty,
    /// It has a picture for its new size.
    Follows,
}

/// None when the window doesn't answer within `patience`.
pub(crate) fn look(window: HWND, patience: Duration) -> Option<Shot> {
    if unsafe { IsHungAppWindow(window) } != 0 { return None; }
    if WAITING.fetch_add(1, Ordering::AcqRel) >= 2 { WAITING.fetch_sub(1, Ordering::AcqRel); return None; }
    let (send, receive) = mpsc::sync_channel(1);
    let handle = window as isize;
    let started = std::thread::Builder::new().name("window look".into()).spawn(move || {
        let shot = unsafe { print(handle as HWND) };
        WAITING.fetch_sub(1, Ordering::AcqRel);
        let _ = send.try_send(shot);
    });
    if started.is_err() { WAITING.fetch_sub(1, Ordering::AcqRel); return None; }
    receive.recv_timeout(patience).ok().flatten()
}

unsafe fn print(window: HWND) -> Option<Shot> {
    unsafe {
        SetThreadDpiAwarenessContext(DPI_AWARENESS_CONTEXT_PER_MONITOR_AWARE_V2);
        let (mut bounds, mut client, mut origin) = (RECT::default(), RECT::default(), POINT::default());
        if IsWindowVisible(window) == 0 || GetWindowRect(window, &mut bounds) == 0 || GetClientRect(window, &mut client) == 0
            || ClientToScreen(window, &mut origin) == 0 { return None; }
        let (wide, high) = (bounds.right - bounds.left, bounds.bottom - bounds.top);
        let (left, top) = (origin.x - bounds.left, origin.y - bounds.top);
        if !(64..=16384).contains(&wide) || !(64..=16384).contains(&high) || client.right < 64 || client.bottom < 64
            || left < 0 || top < 0 || left + client.right > wide || top + client.bottom > high { return None; }
        let memory = CreateCompatibleDC(std::ptr::null_mut());
        if memory.is_null() { return None; }
        let info = BITMAPINFO { bmiHeader: BITMAPINFOHEADER { biSize: size_of::<BITMAPINFOHEADER>() as u32, biWidth: wide, biHeight: -high,
            biPlanes: 1, biBitCount: 32, ..Default::default() }, ..Default::default() };
        let mut bits = std::ptr::null_mut();
        let bitmap = CreateDIBSection(memory, &info, DIB_RGB_COLORS, &mut bits, std::ptr::null_mut(), 0);
        let mut shot = None;
        if !bitmap.is_null() && !bits.is_null() {
            let previous = SelectObject(memory, bitmap);
            if PrintWindow(window, memory, RENDER_FULL_CONTENT) != 0 {
                GdiFlush();
                let pixels = std::slice::from_raw_parts(bits.cast::<u32>(), (wide * high) as usize);
                let mut points = Vec::with_capacity(((client.right / STEP + 1) * (client.bottom / STEP + 1)) as usize);
                for y in (0..client.bottom).step_by(STEP as usize) {
                    let row = ((top + y) * wide + left) as usize;
                    points.extend(pixels[row..row + client.right as usize].iter().step_by(STEP as usize).map(|point| point & 0xFF_FFFF));
                }
                shot = Some(Shot { width: client.right, height: client.bottom, columns: (client.right as usize).div_ceil(STEP as usize), points });
            }
            SelectObject(memory, previous);
        }
        if !bitmap.is_null() { DeleteObject(bitmap); }
        DeleteDC(memory);
        shot
    }
}

fn near(one: u32, other: u32) -> bool {
    [0, 8, 16].iter().all(|shift| ((one >> shift & 255) as i32 - (other >> shift & 255) as i32).abs() <= 12)
}

/// Points that aren't of the commonest colour, in a thousand.
fn varied(points: impl Iterator<Item = u32> + Clone) -> usize {
    let mut bins = vec![(0usize, 0u32); 4096];
    for point in points.clone() {
        let bin = &mut bins[((point >> 20 & 15) << 8 | (point >> 12 & 15) << 4 | point >> 4 & 15) as usize];
        if bin.0 == 0 { bin.1 = point; }
        bin.0 += 1;
    }
    let common = bins.iter().max_by_key(|bin| bin.0).map_or(0, |bin| bin.1);
    let (mut all, mut different) = (0, 0);
    for point in points { all += 1; different += usize::from(!near(point, common)); }
    if all == 0 { 0 } else { different * 1000 / all }
}

impl Shot {
    /// A real picture, not a flat window or a few words on one.
    pub(crate) fn pictured(&self) -> bool { varied(self.points.iter().copied()) >= 100 }

    /// The share of `self` found at the same points of `now`, in a thousand.
    fn found_in(&self, now: &Shot) -> usize {
        if now.width < self.width || now.height < self.height || self.points.is_empty() { return 0; }
        let same = self.points.iter().enumerate().filter(|(at, point)| {
            let (x, y) = (at % self.columns, at / self.columns);
            now.points.get(y * now.columns + x).is_some_and(|other| near(**point, *other))
        }).count();
        same * 1000 / self.points.len()
    }

    /// The same menu, a selected line or a ticked box aside.
    pub(crate) fn like(&self, now: &Shot) -> bool { self.width == now.width && self.height == now.height && self.found_in(now) >= 750 }

    /// `self` was taken before the window grew, `now` after; `old` is where the window was.
    pub(crate) fn verdict(&self, now: &Shot, old: Place) -> Verdict {
        if varied(now.points.iter().copied()) < 5 { return Verdict::Empty; }
        // A pointer over a line can light it: a few points may differ.
        if self.found_in(now) < 970 { return Verdict::Follows; }
        // Without its frame the window can show a strip of the menu that the frame used to cut off.
        let (wide, high) = (old[2] - old[0], old[3] - old[1]);
        let around = now.points.iter().enumerate().filter_map(|(at, point)| {
            let (x, y) = ((at % now.columns) as i32 * STEP, (at / now.columns) as i32 * STEP);
            let left_behind = x >= old[0] && x < old[2] && y >= old[1] && y < old[3];
            (!left_behind && (x >= wide || y >= high)).then_some(*point)
        });
        // A larger view of the same scene keeps the corner too, but draws the rest.
        if varied(around) > 10 { Verdict::Follows } else { Verdict::Unchanged }
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    fn shot(width: i32, height: i32, draw: impl Fn(i32, i32) -> u32) -> Shot {
        let points = (0..height).step_by(STEP as usize).flat_map(|y| (0..width).step_by(STEP as usize).map(move |x| (x, y))).map(|(x, y)| draw(x, y)).collect();
        Shot { width, height, columns: (width as usize).div_ceil(STEP as usize), points }
    }
    fn menu(x: i32, y: i32) -> u32 { ((x * 255 / 960) as u32) << 16 | ((y * 255 / 540) as u32) << 8 | if (x / 60 + y / 60) % 2 == 0 { 40 } else { 200 } }
    fn inside(x: i32, y: i32) -> bool { x < 960 && y < 540 }

    #[test]
    fn a_menu_that_stays_in_the_corner_is_told_from_a_game_that_fills_its_window() {
        let before = shot(960, 540, menu);
        assert!(before.pictured());
        // Where it was on a 1920 x 1080 screen: in the middle, with its frame.
        let old = [470, 240, 1450, 830];
        let cut = shot(944, 491, menu);
        assert_eq!(cut.verdict(&shot(1920, 1080, |x, y| if inside(x, y) { menu(x, y) } else { 0 }), old), Verdict::Unchanged, "a strip the frame used to cut off");
        let alone = shot(1920, 1080, |x, y| if inside(x, y) { menu(x, y) } else { 0 });
        assert_eq!(before.verdict(&alone, old), Verdict::Unchanged);
        let twice = shot(1920, 1080, |x, y| if inside(x, y) { menu(x, y) }
            else if (480..1440).contains(&x) && (270..810).contains(&y) { menu(x - 480, y - 270) } else { 0 });
        assert_eq!(before.verdict(&twice, old), Verdict::Unchanged, "the menu it had drawn before");
        let stretched = shot(1920, 1080, |x, y| menu(x / 2, y / 2));
        assert_eq!(before.verdict(&stretched, old), Verdict::Follows);
        let wider = shot(1920, 1080, |x, y| menu(x % 960, y % 540) ^ if inside(x, y) { 0 } else { 0x404040 });
        assert_eq!(before.verdict(&wider, old), Verdict::Follows, "a larger view of the same scene");
        assert_eq!(before.verdict(&shot(1920, 1080, |_, _| 0), old), Verdict::Empty);
        let centred = shot(1920, 1080, |x, y| if (480..1440).contains(&x) && (270..810).contains(&y) { menu(x - 480, y - 270) } else { 0 });
        assert_eq!(before.verdict(&centred, old), Verdict::Follows, "it put itself in the middle");
    }

    #[test]
    fn another_line_selected_is_the_same_menu_and_a_game_is_not() {
        let before = shot(960, 540, menu);
        let line = shot(960, 540, |x, y| if (400..440).contains(&y) && x < 300 { 0xFFFFFF } else { menu(x, y) });
        assert!(before.like(&line));
        assert!(!before.like(&shot(960, 540, |x, y| menu(959 - x, y) ^ 0x808080)));
        assert!(!before.like(&shot(960, 540, |_, _| 0)));
        // A few words on a flat window are no picture to judge.
        assert!(!shot(960, 540, |x, y| if y < 20 && x < 300 { 0xFFFFFF } else { 0x202020 }).pictured());
    }
}
