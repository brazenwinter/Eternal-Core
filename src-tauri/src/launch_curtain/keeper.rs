//! Who watches over the launch window (gate.rs has the rules).
//!
//! It runs by itself and needs nobody: not the watch of the launch, which can be held up by a window that answers nobody or
//! by a store that is starting again, nor Aster's own page. Tried with a window whose program had stopped: to make it
//! transparent takes 0.2 ms, while to change its style waits for the program. So the first thing it does is that.
use super::*;
use super::gate::{Front, Gate, Who, Why};
use std::sync::Arc;

/// The launch window that is up: whose it is, and the style its window had. Who takes this takes the launch window down.
pub(super) struct Up { pub(super) launch: u64, pub(super) handle: isize, pub(super) style: isize }
pub(super) static UP: Mutex<Option<Up>> = Mutex::new(None);

pub(super) fn is_up(launch: u64) -> bool { UP.lock().unwrap_or_else(|e| e.into_inner()).as_ref().is_some_and(|up| up.launch == launch) }

pub(super) fn take_up(launch: u64) -> Option<Up> { UP.lock().unwrap_or_else(|e| e.into_inner()).take_if(|up| up.launch == launch) }

/// The latest launch: closing a panel asks whether its launch window can still come up.
static LATEST: Mutex<std::sync::Weak<Held>> = Mutex::new(std::sync::Weak::new());

/// False once the game is the player's, or the launch window was taken away for good: nothing of Aster goes back over it.
pub(super) fn may_come_back() -> bool {
    let held = LATEST.lock().unwrap_or_else(|e| e.into_inner()).upgrade();
    held.is_none_or(|held| held.serial != LATEST_LAUNCH.load(Ordering::Acquire) || held.gate().may_rise(there))
}

#[derive(Clone, Copy)]
struct Told { window: isize, front: Front, hold: Duration, game: Option<ForegroundOwner>, at: Instant }

pub(super) struct Held {
    pub(super) app: AppHandle,
    pub(super) serial: u64,
    id: String,
    gate: Mutex<Gate>,
    told: Mutex<Option<Told>>,
}

/// The game that was given is still there. An emulator can take its window away and make another one.
fn there(who: Who) -> bool {
    live_process_creation(who.pid) == Some(who.birth) && (!who.emulator || unsafe { IsWindowVisible(who.window as HWND) } != 0)
}

impl Held {
    pub(super) fn new(app: &AppHandle, serial: u64, id: &str) -> Arc<Self> {
        let held = Arc::new(Self { app: app.clone(), serial, id: id.to_owned(), gate: Mutex::new(Gate::new()), told: Mutex::new(None) });
        // Two launches can cross here: the older one never takes the place of the newer.
        let mut latest = LATEST.lock().unwrap_or_else(|e| e.into_inner());
        if latest.upgrade().is_none_or(|other| other.serial < serial) { *latest = Arc::downgrade(&held); }
        drop(latest);
        held
    }
    fn gate(&self) -> std::sync::MutexGuard<'_, Gate> { self.gate.lock().unwrap_or_else(|e| e.into_inner()) }
    pub(super) fn rise(&self) -> bool {
        let (up, closed) = {
            let mut gate = self.gate();
            let before = gate.over();
            (gate.rise(there), gate.over().filter(|_| before.is_none()))
        };
        if let Some(why) = closed { crate::log::warn(&format!("launch {}: the launch screen does not come back any more ({why:?})", self.id)); }
        up
    }
    pub(super) fn fell(&self) { self.gate().fell(); }
    pub(super) fn beat(&self) { self.gate().beat(); }
    pub(super) fn over(&self) -> Option<Why> { self.gate().over() }
    pub(super) fn give(&self, game: Surface, emulator: bool) {
        self.gate().give(Who { window: game.hwnd as isize, pid: game.game, birth: game.birth, emulator });
    }

    /// What is in front is looked at again when it changes, and a few times a second.
    pub(super) fn wants(&self, front: HWND) -> bool {
        self.told.lock().unwrap_or_else(|e| e.into_inner()).is_none_or(|told| told.window != front as isize || told.at.elapsed() >= BACKGROUND_POLL)
    }
    pub(super) fn tell(&self, window: HWND, front: Front, hold: Duration, game: Option<Surface>) {
        let game = game.map(|game| ForegroundOwner { hwnd: game.hwnd as isize, thread: game.thread, pid: game.owner, birth: game.birth });
        *self.told.lock().unwrap_or_else(|e| e.into_inner()) = Some(Told { window: window as isize, front, hold, game, at: Instant::now() });
    }

    /// Looks after the launch window until the launch is over.
    pub(super) fn keep(self: &Arc<Self>, main: isize) {
        let held = self.clone();
        let started = std::thread::Builder::new().name("launch keeper".into()).spawn(move || held.watch(main as HWND));
        if let Err(error) = started { crate::log::warn(&format!("launch {}: nobody watches over the launch screen, {error}", self.id)); }
    }

    fn watch(&self, main: HWND) {
        let mut last = Instant::now();
        let mut left_behind = Duration::ZERO;
        loop {
            std::thread::sleep(Duration::from_millis(100));
            let step = last.elapsed();
            last = Instant::now();
            let state = active(self.serial);
            // A black layer can outlive its launch when the watch is held up by a window that answers nobody.
            let layered = prompt_backdrop::up(self.serial);
            if state.is_none() && !self.gate().covered() && !layered { return; }
            // The player sent the launch screen away, and the watch is held up by a window that answers nobody before it can
            // close its own black layer. In an ordinary launch that happens at the next pass.
            left_behind = if state == Some(false) && layered { left_behind + step.min(Duration::from_millis(250)) } else { Duration::ZERO };
            if left_behind >= Duration::from_secs(2) {
                crate::log::warn(&format!("launch {}: its black layer was left behind, taken away", self.id));
                prompt_backdrop::vanish(self.serial);
            }
            let front = unsafe { GetForegroundWindow() };
            let told = *self.told.lock().unwrap_or_else(|e| e.into_inner());
            // Only what was said of this very window, and only while there is something of it to see.
            let seen = told.filter(|told| told.window == front as isize
                && (front.is_null() || front == main || nothing_to_see(front).is_none()));
            let kind = if state != Some(true) { Front::Dismissed } else if crate::in_game_turn::under_way() { Front::Turning }
                else { seen.map_or(Front::Waiting, |told| told.front) };
            let sound = ACTIVE.lock().unwrap_or_else(|e| e.into_inner()).as_ref()
                .is_some_and(|r| r.serial == self.serial && r.sound_until.is_some_and(|end| Instant::now() < end));
            let black = state != Some(false) && layered;
            let why = self.gate().tick(step, black, kind, told.map_or(Duration::ZERO, |told| told.hold), sound);
            if let Some(why) = why {
                self.leave(main, front, why, told.and_then(|told| told.game));
                return;
            }
        }
    }

    fn leave(&self, main: HWND, front: HWND, why: Why, game: Option<ForegroundOwner>) {
        crate::log::warn(&format!("launch {}: the launch screen is taken away by its keeper ({why:?}), in front: {}", self.id,
            if front == main { "Aster".to_owned() } else { exe_of(window_process(front)).map_or_else(|| "nothing".to_owned(), |exe| file_name(&exe).to_owned()) }));
        let aster = front == main || front.is_null();
        // The watch may be held up inside the very act of taking it down: then what is left to do is to make it transparent.
        let covering = self.gate().covered();
        let up = take_up(self.serial);
        // The same window serves the next launch, which may have begun meanwhile.
        let latest = LATEST_LAUNCH.load(Ordering::Acquire) == self.serial;
        prompt_backdrop::vanish(self.serial);
        if (up.is_some() || covering && latest) && (!aster || unsafe { IsHungAppWindow(main) } != 0) { fade(main); }
        if aster {
            // The game stays there to be resumed, or Aster is simply back.
            if !game.is_some_and(|game| release_to(self.serial, game)) {
                if let Some(request) = ACTIVE.lock().unwrap_or_else(|e| e.into_inner()).as_mut().filter(|r| r.serial == self.serial) { request.cover = false; }
            }
        }
        if let Some(up) = up { take_down(up, Some((&self.app, self.serial))); }
        self.fell();
        if !latest { return; }
        let _ = if aster { self.app.emit_to("main", "game-launch-dismiss", &self.id) } else { self.app.emit("game-curtain-released", &self.id) };
        // The watch of the launch may have been raising it at that very moment.
        for _ in 0..10 {
            std::thread::sleep(Duration::from_millis(100));
            let front = unsafe { GetForegroundWindow() };
            if LATEST_LAUNCH.load(Ordering::Acquire) != self.serial || crate::guide::presented() { return; }
            if !front.is_null() && front != main && left_on_top(main) { unsafe { curtain_below_foreground(main, front); } }
        }
    }
}

/// From what it is now to nothing.
fn fade(main: HWND) {
    let (mut alpha, mut flags) = (255u8, 0u32);
    unsafe { GetLayeredWindowAttributes(main, std::ptr::null_mut(), &mut alpha, &mut flags); }
    let from = if flags & LWA_ALPHA != 0 { f32::from(alpha) } else { 255.0 };
    let began = Instant::now();
    loop {
        let left = 1.0 - (began.elapsed().as_secs_f32() / FADE.as_secs_f32()).min(1.0);
        unsafe { SetLayeredWindowAttributes(main, 0, (from * left * left).round() as u8, LWA_ALPHA); }
        if left <= 0.0 { return; }
        std::thread::sleep(Duration::from_millis(16));
    }
}

/// The launch window goes under what is in front and becomes Aster's ordinary window again.
pub(super) fn take_down(up: Up, launch: Option<(&AppHandle, u64)>) {
    unsafe {
        let hwnd = up.handle as HWND;
        if IsWindow(hwnd) == 0 { return; }
        let overlay = (WS_EX_LAYERED | WS_EX_TRANSPARENT | WS_EX_NOACTIVATE) as isize;
        let panel = crate::guide::presented();
        if !panel { curtain_below_foreground(hwnd, GetForegroundWindow()); }
        // Read after demotion so restoring the overlay flags cannot reapply WS_EX_TOPMOST.
        let style = GetWindowLongPtrW(hwnd, GWL_EXSTYLE);
        SetWindowLongPtrW(hwnd, GWL_EXSTYLE, (style & !overlay) | (up.style & overlay));
        if let Some((app, serial)) = launch.filter(|_| panel) { finish_panel_handoff(app.clone(), up.handle, serial); }
    }
}

/// What the launch window is covering, for the gate. `game`: the window the launch waits for. `asked`: something is open that
/// waits for the player, or a download is under way.
pub(super) fn covered_front(target: &Target, front: HWND, main: Option<HWND>, game: Option<Surface>, sight: &sight::Sight,
    page: Option<ConfigurationWindow>, asked: bool) -> Front {
    if front.is_null() || main == Some(front) {
        // A game that is ready behind Aster is not waiting for a download or an answer any more.
        return match game.filter(|game| game.identified && unsafe { IsWindowVisible(game.hwnd) } != 0 && live_process_creation(game.game) == Some(game.birth)) {
            Some(game) if sight.sees(game.hwnd) == Some(false) => Front::Loading,
            Some(_) => Front::Behind,
            None if asked => Front::Busy,
            None => Front::Waiting,
        };
    }
    if page.is_some_and(|page| page.handle == front as isize) { return Front::Busy; }
    // An emulator's window is the game only once it runs it: until then the launch does not wait for that window.
    let known = game.filter(|game| game.hwnd == front && game.identified)
        .or_else(|| candidate(target, front).filter(|found| found.identified && !target.emulator));
    match (known, sight.sees(front)) {
        (Some(game), Some(true)) => if game.fullscreen { Front::Shown } else { Front::Framed },
        (_, Some(false)) => Front::Loading,
        (Some(game), None) => if game.fullscreen { Front::Unseen } else { Front::Unsure },
        (None, _) if spawned_emulator_window(target, front) => Front::Small,
        (None, _) if own_window(target, front) || same_package(target, front) => {
            // One that answers nobody is loading. One that cannot be seen through, as large as the screen, is the game's picture.
            if unsafe { IsHungAppWindow(front) } != 0 { Front::Loading }
            else if covers_its_monitor(front) && !see_through(front) { Front::Whole } else { Front::Small }
        }
        (None, _) if asked => Front::Busy,
        (None, _) => Front::Waiting,
    }
}

/// Another program of the same Microsoft Store game, outside its folder: launch_surface() covers it too.
fn same_package(target: &Target, hwnd: HWND) -> bool {
    target.family.as_deref().is_some_and(|family| !interactive_window(hwnd)
        && Process::open(window_process(hwnd)).and_then(|process| process.package_id(GetPackageFamilyName)).is_some_and(|own| own.eq_ignore_ascii_case(family)))
}

fn see_through(hwnd: HWND) -> bool {
    let (mut alpha, mut flags) = (255u8, 0u32);
    unsafe { GetWindowLongPtrW(hwnd, GWL_EXSTYLE) & WS_EX_LAYERED as isize != 0
        && GetLayeredWindowAttributes(hwnd, std::ptr::null_mut(), &mut alpha, &mut flags) != 0 && flags & LWA_ALPHA != 0 && alpha == 0 }
}
