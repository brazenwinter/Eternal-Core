//! Core 2.4.x: Steam's copy of a press (the 2.4.0 tour: with his Steam Controller, "Core's menus" acted twice per press).
//!
//! Core 2.4.0 reads the Steam Controller itself, through SDL (guide.rs). Steam keeps running in the background (his rule), and
//! outside a Steam game Steam's Desktop layout turns the same presses into keys and mouse clicks, sent with SendInput. So each
//! press reached Core's menus twice: once from SDL and once as Steam's key. 2.4.0 dropped such a key in the page only when it
//! came within 160 ms AFTER a pad sample the page had already seen, but Steam's key usually reaches the page first (SDL is
//! polled every 8 ms and its sample travels through an event and the next frame), so most presses still acted twice.
//!
//! The fix here needs no guess about which arrives first. Windows marks input a program sends as "injected" (LLKHF_INJECTED,
//! LLMHF_INJECTED); a real keyboard or mouse never is. While SDL has a Steam Controller open, Steam runs and one of Core's
//! own windows is in front, a low-level keyboard and mouse filter drops an injected key or click that goes with a change of
//! that controller: one SDL saw up to `PAIR_MS` before it, or one SDL sees within `WAIT_MS` after it (the key came first).
//! Everything else passes: a real keyboard and mouse, pointer moves and the wheel (the trackpads as a mouse), Core's own sent
//! input (`CORE_INPUT_MARK`), Aster's foreground key, and anything sent with no controller change near it (a phone remote app,
//! Windows' on-screen keyboard). A key or click that was dropped has its release and its repeats dropped too, and nothing else.
//!
//! Proof in aster.log: one `[core:pads] Steam Controller sources: …` line when SDL opens one, `[core:pads] Steam copy filter
//! on/off …` when the filter starts or stops, and one `[core:pads] dropped Steam's copy of <key> (<why>)` line per press it drops.

use std::collections::{HashMap, HashSet};

/// dwExtraInfo on input Core sends itself (the Wii Remote's click, Core Control, the mute shortcut): never dropped.
pub const CORE_INPUT_MARK: usize = 0x436F_7265; // "Core"
/// A Steam key or click is the same press as a change of the controller SDL saw up to this long before it.
pub const PAIR_MS: u64 = 150;
/// A Steam key or click that arrived before SDL saw the change waits this long for it (SDL is polled every 8 to 12 ms).
pub const WAIT_MS: u64 = 50;
/// The unassigned key Aster sends to take the foreground (guide.rs, launcher.rs): always passes.
const FOREGROUND_KEY: u32 = 0xE8;

#[derive(Clone, Copy, Debug, PartialEq, Eq, Hash)]
pub enum Button { Left, Right, Middle, Back, Forward }

#[derive(Clone, Copy, Debug, PartialEq, Eq)]
pub enum Input {
    Key { vk: u32, down: bool },
    Click { button: Button, down: bool },
    Wheel,
    Move,
}

/// What the filter knows when an input arrives.
#[derive(Clone, Copy, Debug, Default)]
pub struct Context {
    /// One of Core's own windows is in front (Core's menus, its panel over a game).
    pub core_front: bool,
    /// SDL has a Steam Controller open.
    pub controller_open: bool,
    pub steam_running: bool,
    /// Windows says a program sent it.
    pub injected: bool,
    /// Core sent it itself.
    pub core_mark: bool,
    /// Core 3.1.0 (T5): the window in front is one of Core's own web windows (the Steam store window, a sign-in), where
    /// the controller drives a web page as a pointer and Steam's trackpad clicks are wanted (Steam's age check).
    pub web_window: bool,
}

#[derive(Clone, Copy, Debug, PartialEq, Eq)]
pub enum Why {
    /// SDL saw the controller change this many ms before Steam's copy arrived.
    After(u64),
    /// Steam's copy arrived first; SDL saw the change this many ms later.
    Before(u64),
    /// A repeat of a key whose press was dropped.
    Held,
    /// The release of a key or click whose press was dropped.
    Release,
}

#[derive(Clone, Copy, Debug, PartialEq, Eq)]
pub enum Verdict { Pass, Drop(Why), Wait }

/// Could this input be Steam's copy of a press Core reads itself? Not yet whether a controller change goes with it.
pub fn steam_copy_possible(input: Input, ctx: &Context) -> bool {
    let pressed = match input {
        Input::Key { vk, down } => down && vk != FOREGROUND_KEY,
        // Core 3.1.0 (T5): a click in Core's own web window always passes (his trackpad clicks on Steam's pages).
        Input::Click { down, .. } => down && !ctx.web_window,
        Input::Wheel | Input::Move => false,
    };
    pressed && ctx.injected && !ctx.core_mark && ctx.core_front && ctx.controller_open && ctx.steam_running
}

/// The filter's memory: which keys and buttons it dropped the press of, so their repeats and releases go too.
#[derive(Default, Debug)]
pub struct Gate { keys: HashSet<u32>, buttons: HashSet<Button> }

impl Gate {
    fn hold(&mut self, input: Input) {
        match input {
            Input::Key { vk, .. } => { self.keys.insert(vk); }
            Input::Click { button, .. } => { self.buttons.insert(button); }
            Input::Wheel | Input::Move => {}
        }
    }

    /// The first look, with no waiting. `activity`: when SDL last saw the Steam Controller change (uptime ms).
    pub fn first_look(&mut self, input: Input, ctx: &Context, now: u64, activity: Option<u64>) -> Verdict {
        match input {
            Input::Move | Input::Wheel => Verdict::Pass,
            Input::Key { vk, down: false } => if self.keys.remove(&vk) { Verdict::Drop(Why::Release) } else { Verdict::Pass },
            Input::Click { button, down: false } => if self.buttons.remove(&button) { Verdict::Drop(Why::Release) } else { Verdict::Pass },
            Input::Key { vk, down: true } if self.keys.contains(&vk) => Verdict::Drop(Why::Held),
            Input::Click { button, down: true } if self.buttons.contains(&button) => Verdict::Drop(Why::Held),
            _ if !steam_copy_possible(input, ctx) => Verdict::Pass,
            _ => match activity.filter(|at| now.saturating_sub(*at) <= PAIR_MS) {
                Some(at) => {
                    self.hold(input);
                    Verdict::Drop(if at > now { Why::Before(at - now) } else { Why::After(now - at) })
                }
                None => Verdict::Wait,
            },
        }
    }

    /// After a `Wait`: dropped if SDL saw the controller change by now (`at` is when the input arrived).
    pub fn settle(&mut self, input: Input, at: u64, activity: Option<u64>) -> Verdict {
        match activity.filter(|seen| *seen + PAIR_MS >= at && *seen <= at + WAIT_MS) {
            Some(seen) => {
                self.hold(input);
                Verdict::Drop(if seen >= at { Why::Before(seen - at) } else { Why::After(at - seen) })
            }
            None => Verdict::Pass,
        }
    }

    /// The filter (re)starts: nothing is held.
    pub fn reset(&mut self) { self.keys.clear(); self.buttons.clear(); }
}

/// Steam Controller state reduced to what a press is: every button, and each stick and trigger in a few steps (a resting
/// stick's noise stays inside one step).
pub fn signature(buttons: u32, axes: [i16; 6]) -> u64 {
    fn step(magnitude: i32) -> u64 {
        if magnitude < 6_500 { 0 } else { 1 + ((magnitude - 6_500) / 5_000).min(4) as u64 }
    }
    let mut signature = u64::from(buttons);
    for (index, value) in axes.iter().enumerate() {
        let value = i32::from(*value);
        let size = step(value.abs());
        let level = if size > 0 && value < 0 && index < 4 { size | 8 } else { size }; // a side only once it's a step
        signature |= level << (32 + 4 * index);
    }
    signature
}

/// One Steam Controller SDL has open: its SDL id, buttons, axes and SDL's driver (pads.rs driver_name).
pub type Sample = (u32, u32, [i16; 6], &'static str);

/// The SDL side: watches every open Steam Controller and says when one changed (a press, a release, a stick or trigger step).
#[derive(Default, Debug)]
pub struct Tracker { seen: HashMap<u32, u64> }

#[derive(Clone, Copy, Debug, PartialEq, Eq, Default)]
pub struct Change {
    /// A controller that was open last time changed.
    pub activity: bool,
    /// Whether any Steam Controller is open now, and whether that differs from last time.
    pub open: bool,
    pub opened_or_closed: bool,
}

impl Tracker {
    pub fn sample(&mut self, pads: &[Sample]) -> Change {
        let was_open = !self.seen.is_empty();
        let mut activity = false;
        let mut next = HashMap::with_capacity(pads.len());
        for &(id, buttons, axes, _) in pads {
            let now = signature(buttons, axes);
            if self.seen.get(&id).is_some_and(|before| *before != now) { activity = true; }
            next.insert(id, now);
        }
        self.seen = next;
        let open = !self.seen.is_empty();
        Change { activity, open, opened_or_closed: open != was_open }
    }
}

/// The key's name in the log. Letters and digits are named only as such (no text a person types goes to the log).
pub fn key_name(vk: u32) -> String {
    let name = match vk {
        0x08 => "Backspace", 0x09 => "Tab", 0x0D => "Enter", 0x10 | 0xA0 | 0xA1 => "Shift", 0x11 | 0xA2 | 0xA3 => "Ctrl",
        0x12 | 0xA4 | 0xA5 => "Alt", 0x1B => "Escape", 0x20 => "Space", 0x21 => "Page Up", 0x22 => "Page Down", 0x23 => "End",
        0x24 => "Home", 0x25 => "Left", 0x26 => "Up", 0x27 => "Right", 0x28 => "Down", 0x2E => "Delete", 0x5B | 0x5C => "Windows",
        0x5D => "Menu key", 0x70..=0x87 => return format!("F{}", vk - 0x6F), 0xA6 => "Browser Back", 0xA7 => "Browser Forward",
        0xAD => "Mute", 0xAE => "Volume Down", 0xAF => "Volume Up", 0xB0 => "Next Track", 0xB1 => "Previous Track",
        0xB3 => "Play/Pause", 0x30..=0x39 => "a digit key", 0x41..=0x5A => "a letter key",
        _ => return format!("key 0x{vk:02x}"),
    };
    name.to_owned()
}

/// What Core's menus would have done with it (src/input.ts KEYS), for the log.
fn core_meaning(vk: u32) -> Option<&'static str> {
    Some(match vk {
        0x0D | 0x20 => "A", 0x1B | 0x08 => "B", 0x25 => "left", 0x26 => "up", 0x27 => "right", 0x28 => "down", 0x09 => "Home",
        0x5D | 0x79 => "Start",
        _ => return None,
    })
}

/// The one log line for a dropped press (none for its repeats and release).
pub fn drop_line(input: Input, why: Why) -> Option<String> {
    let what = match input {
        Input::Key { vk, .. } => match core_meaning(vk) { Some(meaning) => format!("{} ({meaning})", key_name(vk)), None => key_name(vk) },
        Input::Click { button, .. } => match button {
            Button::Left => "a left click", Button::Right => "a right click", Button::Middle => "a middle click",
            Button::Back => "a mouse Back click", Button::Forward => "a mouse Forward click",
        }.to_owned(),
        Input::Wheel | Input::Move => return None,
    };
    let why = match why {
        Why::After(ms) => format!("Core read the pad {ms} ms before it"),
        Why::Before(ms) => format!("it came first, Core read the pad {ms} ms later"),
        Why::Held | Why::Release => return None,
    };
    Some(format!("[core:pads] dropped Steam's copy of {what} ({why})"))
}

/// The line written when SDL opens a Steam Controller: where Core reads it from.
pub fn sources_line(pads: &[Sample], steam_running: bool) -> String {
    let via: Vec<String> = pads.iter().map(|(id, _, _, driver)| format!("SDL pad {id} via {driver}")).collect();
    format!("[core:pads] Steam Controller sources: Core reads it itself ({}); Core's menus take no other copy of it: web gamepads \
        are unused while SDL reads pads, Steam's stand-in pad is left closed, Steam's Desktop layout keys and clicks are dropped \
        while Core is in front (Steam {})", via.join(", "), if steam_running { "running" } else { "not running now" })
}

/// Called by the controller loop (guide.rs) every time round with each open Steam Controller.
pub fn sample(tracker: &mut Tracker, pads: &[Sample]) {
    let change = tracker.sample(pads);
    #[cfg(windows)]
    filter::note(change, pads);
    #[cfg(not(windows))]
    let _ = change;
}

#[cfg(windows)]
mod filter {
    use super::*;
    use std::cell::RefCell;
    use std::sync::atomic::{AtomicBool, AtomicU32, AtomicU64, Ordering};
    use std::sync::{mpsc, Once, OnceLock};
    use std::time::{Duration, Instant};
    use windows_sys::Win32::UI::WindowsAndMessaging::{
        CallNextHookEx, GetMessageW, PeekMessageW, PostThreadMessageW, SetWindowsHookExW, UnhookWindowsHookEx, KBDLLHOOKSTRUCT,
        LLKHF_INJECTED, LLMHF_INJECTED, MSG, MSLLHOOKSTRUCT, PM_NOREMOVE, WH_KEYBOARD_LL, WH_MOUSE_LL, WM_KEYDOWN, WM_LBUTTONDOWN,
        WM_LBUTTONUP, WM_MBUTTONDOWN, WM_MBUTTONUP, WM_MOUSEHWHEEL, WM_MOUSEMOVE, WM_MOUSEWHEEL, WM_NULL, WM_RBUTTONDOWN,
        WM_RBUTTONUP, WM_SYSKEYDOWN, WM_XBUTTONDOWN, WM_XBUTTONUP,
    };

    static OPEN: AtomicBool = AtomicBool::new(false);
    static STEAM: AtomicBool = AtomicBool::new(false);
    /// When SDL last saw a Steam Controller change (crate::guide::uptime_ms), 0 for never.
    static ACTIVITY: AtomicU64 = AtomicU64::new(0);
    static THREAD: AtomicU32 = AtomicU32::new(0);
    enum Note { Line(String), CheckSteam }
    static NOTES: OnceLock<mpsc::Sender<Note>> = OnceLock::new();
    thread_local! { static GATE: RefCell<Gate> = RefCell::new(Gate::default()); }

    fn now() -> u64 { crate::guide::uptime_ms() }
    fn activity() -> Option<u64> { match ACTIVITY.load(Ordering::Acquire) { 0 => None, at => Some(at) } }
    fn say(line: String) { if let Some(notes) = NOTES.get() { let _ = notes.send(Note::Line(line)); } }
    fn wake() {
        let thread = THREAD.load(Ordering::Acquire);
        if thread != 0 { unsafe { PostThreadMessageW(thread, WM_NULL, 0, 0); } }
    }

    pub(super) fn note(change: Change, pads: &[Sample]) {
        if change.activity { ACTIVITY.store(now(), Ordering::Release); }
        if !change.opened_or_closed { return; }
        OPEN.store(change.open, Ordering::Release);
        if change.open {
            start();
            // Only when a controller comes or goes: a process snapshot costs a millisecond or two.
            let running = crate::eternal::procs::running("steam.exe");
            STEAM.store(running, Ordering::Release);
            say(sources_line(pads, running));
            if let Some(notes) = NOTES.get() { let _ = notes.send(Note::CheckSteam); }
        }
        wake();
    }

    /// Two threads, started the first time SDL opens a Steam Controller: one writes the log lines and checks every 2 s
    /// whether Steam runs (never on the filter's own thread, which must answer Windows at once), the other owns the filter.
    fn start() {
        static STARTED: Once = Once::new();
        STARTED.call_once(|| {
            let (notes, inbox) = mpsc::channel::<Note>();
            let _ = NOTES.set(notes);
            let _ = std::thread::Builder::new().name("Core Steam copy log".into()).spawn(move || {
                let mut next_check = Instant::now();
                loop {
                    match inbox.recv_timeout(next_check.saturating_duration_since(Instant::now())) {
                        Ok(Note::Line(line)) => crate::log::info(&line),
                        Ok(Note::CheckSteam) => next_check = Instant::now(),
                        Err(mpsc::RecvTimeoutError::Timeout) => {}
                        Err(mpsc::RecvTimeoutError::Disconnected) => return,
                    }
                    if Instant::now() < next_check { continue; }
                    next_check = Instant::now() + Duration::from_secs(2);
                    if !OPEN.load(Ordering::Acquire) { continue; }
                    let running = crate::eternal::procs::running("steam.exe");
                    if STEAM.swap(running, Ordering::AcqRel) != running { wake(); }
                }
            });
            let _ = std::thread::Builder::new().name("Core Steam copy filter".into()).spawn(|| unsafe { run() });
        });
    }

    unsafe fn run() {
        let mut message: MSG = std::mem::zeroed();
        PeekMessageW(&mut message, std::ptr::null_mut(), 0, 0, PM_NOREMOVE);
        THREAD.store(windows_sys::Win32::System::Threading::GetCurrentThreadId(), Ordering::Release);
        let mut hooks: Option<(windows_sys::Win32::UI::WindowsAndMessaging::HHOOK, windows_sys::Win32::UI::WindowsAndMessaging::HHOOK)> = None;
        let mut failed = false;
        loop {
            let open = OPEN.load(Ordering::Acquire);
            let steam = STEAM.load(Ordering::Acquire);
            let wanted = open && steam;
            if wanted && hooks.is_none() && !failed {
                GATE.with(|gate| gate.borrow_mut().reset());
                let keys = SetWindowsHookExW(WH_KEYBOARD_LL, Some(keyboard), std::ptr::null_mut(), 0);
                let clicks = SetWindowsHookExW(WH_MOUSE_LL, Some(mouse), std::ptr::null_mut(), 0);
                if keys.is_null() || clicks.is_null() {
                    if !keys.is_null() { UnhookWindowsHookEx(keys); }
                    if !clicks.is_null() { UnhookWindowsHookEx(clicks); }
                    failed = true;
                    let error = windows_sys::Win32::Foundation::GetLastError();
                    crate::log::warn(&format!("[core:pads] Steam copy filter couldn't start (error {error}); the page's own check is all that's left"));
                } else {
                    hooks = Some((keys, clicks));
                    say("[core:pads] Steam copy filter on: Steam runs and Core reads the Steam Controller itself".into());
                }
            } else if !wanted {
                failed = false;
                if let Some((keys, clicks)) = hooks.take() {
                    UnhookWindowsHookEx(keys);
                    UnhookWindowsHookEx(clicks);
                    say(format!("[core:pads] Steam copy filter off: {}", if !open { "no Steam Controller open" } else { "Steam isn't running" }));
                }
            }
            if GetMessageW(&mut message, std::ptr::null_mut(), 0, 0) <= 0 { return; }
        }
    }

    /// The filter's answer for one input: true drops it. Runs on the filter's thread, inside Windows' input path.
    fn judge(input: Input, injected: bool, marked: bool) -> bool {
        let at = now();
        let clicked = matches!(input, Input::Click { down: true, .. });
        let ctx = Context {
            core_front: injected && crate::eternal::procs::core_in_front(),
            controller_open: OPEN.load(Ordering::Acquire),
            steam_running: STEAM.load(Ordering::Acquire),
            injected,
            core_mark: marked,
            // Core 3.1.0 (T5): only for an injected click, only when a Core web window (login_window's list) is in front.
            web_window: clicked && injected && crate::login_window::owns(unsafe { windows_sys::Win32::UI::WindowsAndMessaging::GetForegroundWindow() }),
        };
        if ctx.web_window && ctx.core_front && ctx.controller_open && ctx.steam_running && !marked {
            say("[core:pads] a click in Core's web window passed (Steam's trackpad and triggers click there)".into());
        }
        GATE.with(|gate| {
            let mut gate = gate.borrow_mut();
            let verdict = match gate.first_look(input, &ctx, at, activity()) {
                Verdict::Wait => {
                    // Steam's copy came first: give SDL a moment to see the press (bounded, so input never stalls).
                    while now() < at + WAIT_MS && !activity().is_some_and(|seen| seen >= at) {
                        std::thread::sleep(Duration::from_millis(2));
                    }
                    gate.settle(input, at, activity())
                }
                verdict => verdict,
            };
            match verdict {
                Verdict::Drop(why) => { if let Some(line) = drop_line(input, why) { say(line); } true }
                Verdict::Pass | Verdict::Wait => false,
            }
        })
    }

    unsafe extern "system" fn keyboard(code: i32, wparam: usize, lparam: isize) -> isize {
        if code == 0 {
            let event = &*(lparam as *const KBDLLHOOKSTRUCT);
            let down = matches!(wparam as u32, WM_KEYDOWN | WM_SYSKEYDOWN);
            if judge(Input::Key { vk: event.vkCode, down }, event.flags & LLKHF_INJECTED != 0, event.dwExtraInfo == CORE_INPUT_MARK) { return 1; }
        }
        CallNextHookEx(std::ptr::null_mut(), code, wparam, lparam)
    }

    unsafe extern "system" fn mouse(code: i32, wparam: usize, lparam: isize) -> isize {
        let message = wparam as u32;
        if code == 0 && message != WM_MOUSEMOVE {
            let event = &*(lparam as *const MSLLHOOKSTRUCT);
            let x = || if (event.mouseData >> 16) & 0xffff == 2 { Button::Forward } else { Button::Back };
            let input = match message {
                WM_LBUTTONDOWN | WM_LBUTTONUP => Some(Input::Click { button: Button::Left, down: message == WM_LBUTTONDOWN }),
                WM_RBUTTONDOWN | WM_RBUTTONUP => Some(Input::Click { button: Button::Right, down: message == WM_RBUTTONDOWN }),
                WM_MBUTTONDOWN | WM_MBUTTONUP => Some(Input::Click { button: Button::Middle, down: message == WM_MBUTTONDOWN }),
                WM_XBUTTONDOWN | WM_XBUTTONUP => Some(Input::Click { button: x(), down: message == WM_XBUTTONDOWN }),
                WM_MOUSEWHEEL | WM_MOUSEHWHEEL => Some(Input::Wheel),
                _ => None,
            };
            if let Some(input) = input {
                if judge(input, event.flags & LLMHF_INJECTED != 0, event.dwExtraInfo == CORE_INPUT_MARK) { return 1; }
            }
        }
        CallNextHookEx(std::ptr::null_mut(), code, wparam, lparam)
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    const STEAM: Context = Context { core_front: true, controller_open: true, steam_running: true, injected: true, core_mark: false, web_window: false };
    const ENTER: Input = Input::Key { vk: 0x0D, down: true };
    const ENTER_UP: Input = Input::Key { vk: 0x0D, down: false };

    #[test]
    fn steams_key_after_the_pad_sample_is_dropped() {
        let mut gate = Gate::default();
        assert_eq!(gate.first_look(ENTER, &STEAM, 1_006, Some(1_000)), Verdict::Drop(Why::After(6)));
        assert_eq!(gate.first_look(ENTER_UP, &STEAM, 1_120, Some(1_110)), Verdict::Drop(Why::Release), "its release goes too");
        assert_eq!(gate.first_look(ENTER, &STEAM, 1_000 + PAIR_MS, Some(1_000)), Verdict::Drop(Why::After(PAIR_MS)));
    }

    #[test]
    fn steams_key_before_the_pad_sample_waits_and_is_dropped() {
        let mut gate = Gate::default();
        assert_eq!(gate.first_look(ENTER, &STEAM, 5_000, Some(1_000)), Verdict::Wait, "no controller change yet: wait for SDL");
        assert_eq!(gate.settle(ENTER, 5_000, Some(5_009)), Verdict::Drop(Why::Before(9)));
        assert_eq!(gate.first_look(ENTER_UP, &STEAM, 5_100, Some(5_090)), Verdict::Drop(Why::Release));
        // No change within the wait: not Steam's copy of anything Core read, so it acts.
        assert_eq!(gate.first_look(ENTER, &STEAM, 9_000, Some(5_090)), Verdict::Wait);
        assert_eq!(gate.settle(ENTER, 9_000, Some(5_090)), Verdict::Pass);
        assert_eq!(gate.first_look(ENTER_UP, &STEAM, 9_100, Some(5_090)), Verdict::Pass, "a release of a press that acted acts");
        assert_eq!(gate.settle(ENTER, 9_000, Some(9_000 + WAIT_MS + 1)), Verdict::Pass, "too late to be the same press");
    }

    #[test]
    fn a_held_key_repeats_only_when_its_press_acted() {
        let mut gate = Gate::default();
        assert!(matches!(gate.first_look(ENTER, &STEAM, 1_010, Some(1_000)), Verdict::Drop(_)));
        assert_eq!(gate.first_look(ENTER, &STEAM, 1_600, Some(1_000)), Verdict::Drop(Why::Held), "repeat while held, no change");
        assert_eq!(gate.first_look(ENTER, &STEAM, 1_700, None), Verdict::Drop(Why::Held));
        assert_eq!(gate.first_look(ENTER_UP, &STEAM, 1_800, None), Verdict::Drop(Why::Release));
        assert_eq!(gate.first_look(ENTER, &STEAM, 9_000, None), Verdict::Wait, "after the release a new press is judged afresh");
    }

    #[test]
    fn a_real_keyboard_and_core_itself_always_pass() {
        let mut gate = Gate::default();
        let real = Context { injected: false, ..STEAM };
        assert_eq!(gate.first_look(ENTER, &real, 1_005, Some(1_000)), Verdict::Pass, "a real key typed during the tour");
        assert_eq!(gate.first_look(Input::Key { vk: 0x53, down: true }, &real, 1_005, Some(1_000)), Verdict::Pass, "a real letter");
        let core = Context { core_mark: true, ..STEAM };
        assert_eq!(gate.first_look(Input::Click { button: Button::Left, down: true }, &core, 1_005, Some(1_000)), Verdict::Pass, "the Wii Remote's click");
        assert_eq!(gate.first_look(Input::Key { vk: 0xE8, down: true }, &STEAM, 1_005, Some(1_000)), Verdict::Pass, "Aster's foreground key");
    }

    #[test]
    fn only_while_core_is_in_front_steam_runs_and_sdl_has_the_controller() {
        let mut gate = Gate::default();
        for ctx in [Context { core_front: false, ..STEAM }, Context { steam_running: false, ..STEAM }, Context { controller_open: false, ..STEAM }] {
            assert_eq!(gate.first_look(ENTER, &ctx, 1_005, Some(1_000)), Verdict::Pass, "{ctx:?}");
        }
    }

    #[test]
    fn a_remote_app_key_with_no_controller_change_acts() {
        let mut gate = Gate::default();
        assert_eq!(gate.first_look(ENTER, &STEAM, 60_000, Some(1_000)), Verdict::Wait);
        assert_eq!(gate.settle(ENTER, 60_000, Some(1_000)), Verdict::Pass);
        assert_eq!(gate.first_look(ENTER, &STEAM, 60_000, None), Verdict::Wait);
        assert_eq!(gate.settle(ENTER, 60_000, None), Verdict::Pass);
    }

    #[test]
    fn clicks_from_a_trigger_or_trackpad_are_dropped_moves_and_wheel_pass() {
        let mut gate = Gate::default();
        let click = Input::Click { button: Button::Left, down: true };
        assert_eq!(gate.first_look(click, &STEAM, 2_004, Some(2_000)), Verdict::Drop(Why::After(4)));
        assert_eq!(gate.first_look(Input::Click { button: Button::Left, down: false }, &STEAM, 2_100, Some(2_090)), Verdict::Drop(Why::Release));
        assert_eq!(gate.first_look(Input::Move, &STEAM, 2_004, Some(2_000)), Verdict::Pass, "the trackpad still moves the pointer");
        assert_eq!(gate.first_look(Input::Wheel, &STEAM, 2_004, Some(2_000)), Verdict::Pass, "and still scrolls");
        let right = Input::Click { button: Button::Right, down: true };
        assert_eq!(gate.first_look(right, &STEAM, 3_000, None), Verdict::Wait);
        assert_eq!(gate.settle(right, 3_000, Some(3_012)), Verdict::Drop(Why::Before(12)));
    }

    #[test]
    fn the_filter_starting_again_forgets_held_keys() {
        let mut gate = Gate::default();
        assert!(matches!(gate.first_look(ENTER, &STEAM, 1_010, Some(1_000)), Verdict::Drop(_)));
        gate.reset();
        assert_eq!(gate.first_look(ENTER_UP, &STEAM, 1_100, None), Verdict::Pass);
    }

    #[test]
    fn the_tracker_sees_presses_not_noise_and_never_the_first_sample() {
        let mut tracker = Tracker::default();
        let rest = [120, -90, 40, 0, 0, 0];
        let first = tracker.sample(&[(7, 0, rest, "hidapi")]);
        assert_eq!(first, Change { activity: false, open: true, opened_or_closed: true }, "connecting is no press");
        assert!(!tracker.sample(&[(7, 0, [600, -400, 0, 300, 100, 0], "hidapi")]).activity, "a resting stick's noise");
        assert!(!tracker.sample(&[(7, 0, [-600, 400, 0, -300, 100, 0], "hidapi")]).activity, "noise either side of centre");
        assert!(tracker.sample(&[(7, 1, rest, "hidapi")]).activity, "A pressed");
        assert!(tracker.sample(&[(7, 0, rest, "hidapi")]).activity, "A let go");
        assert!(tracker.sample(&[(7, 0, [0, 20_000, 0, 0, 0, 0], "hidapi")]).activity, "the stick pushed down");
        assert!(tracker.sample(&[(7, 0, [0, 0, 0, 0, 0, 30_000], "hidapi")]).activity, "the right trigger pulled");
        let gone = tracker.sample(&[]);
        assert_eq!(gone, Change { activity: false, open: false, opened_or_closed: true });
        assert!(!tracker.sample(&[(9, 1, rest, "hidapi")]).activity, "reconnecting with a button held is no new press");
    }

    #[test]
    fn signature_keeps_the_stick_side() {
        assert_ne!(signature(0, [-20_000, 0, 0, 0, 0, 0]), signature(0, [20_000, 0, 0, 0, 0, 0]));
        assert_eq!(signature(0, [1_000, -1_000, 0, 0, 0, 0]), signature(0, [0; 6]));
    }

    #[test]
    fn log_lines_name_the_press_never_typed_text() {
        assert_eq!(drop_line(ENTER, Why::After(6)).unwrap(), "[core:pads] dropped Steam's copy of Enter (A) (Core read the pad 6 ms before it)");
        assert_eq!(drop_line(Input::Key { vk: 0x28, down: true }, Why::Before(9)).unwrap(),
            "[core:pads] dropped Steam's copy of Down (down) (it came first, Core read the pad 9 ms later)");
        assert_eq!(drop_line(Input::Key { vk: 0x53, down: true }, Why::After(3)).unwrap(),
            "[core:pads] dropped Steam's copy of a letter key (Core read the pad 3 ms before it)");
        assert!(drop_line(Input::Click { button: Button::Left, down: true }, Why::After(1)).unwrap().contains("a left click"));
        assert!(drop_line(ENTER, Why::Held).is_none() && drop_line(ENTER_UP, Why::Release).is_none(), "one line per press");
        let sources = sources_line(&[(3, 0, [0; 6], "hidapi")], true);
        assert!(sources.starts_with("[core:pads] Steam Controller sources: Core reads it itself (SDL pad 3 via hidapi)"));
        assert!(sources.ends_with("(Steam running)"));
    }

    #[test]
    fn a_click_in_cores_web_window_passes_but_keys_still_drop() {
        let mut gate = Gate::default();
        let web = Context { web_window: true, ..STEAM };
        let click = Input::Click { button: Button::Left, down: true };
        assert_eq!(gate.first_look(click, &web, 1_006, Some(1_000)), Verdict::Pass);
        assert_eq!(gate.first_look(click, &STEAM, 1_006, Some(1_000)), Verdict::Drop(Why::After(6)), "in Core's menus it still drops");
        assert_eq!(gate.first_look(ENTER, &web, 1_206, Some(1_200)), Verdict::Drop(Why::After(6)), "keys keep their filter");
    }
}
