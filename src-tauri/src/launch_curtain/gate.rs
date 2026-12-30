//! The one door of the launch window.
//!
//! launch_curtain.rs works out the best moment for the launch window to come and to go, from many signs. This file says
//! what can never happen, whatever those signs are (Andrea, 28 Dec: «almeno sulla carta deve essere una roba a prova di
//! bomba»):
//!   - once the player has been given the game, the launch window does not come back over it;
//!   - over a game that is there, it has a limit for every case, counted over the whole launch and never started again;
//!   - it goes even when the code that should have taken it away has stopped;
//!   - once it has been taken away for one of these reasons, it is gone for this launch.
//! There is nothing of Windows in here, so that every sequence can be tried (the tests below).
use std::time::Duration;

#[derive(Clone, Copy, Debug, PartialEq, Eq)]
pub(super) struct Who { pub(super) window: isize, pub(super) pid: u32, pub(super) birth: u64, pub(super) emulator: bool }

/// What the launch window is covering.
#[derive(Clone, Copy, Debug, PartialEq, Eq)]
pub(super) enum Front {
    /// Nothing of the game: Aster, the program of a store, the desktop.
    Waiting,
    /// The same, with a download or a question for the player open.
    Busy,
    /// The game is ready and Windows keeps Aster in front of it.
    Behind,
    /// The game is being taken off a screen of its own (in_game_turn.rs).
    Turning,
    /// The game, as large as the screen: with nothing in it yet; with a picture Aster cannot see; with its picture.
    Loading, Unseen, Shown,
    /// The game, in a window: with its picture; or with one Aster cannot see, which may still be a splash.
    Framed, Unsure,
    /// A window of the game's files that was not taken for the game: as large as the screen, or smaller.
    Whole, Small,
    /// The player sent the launch window away.
    Dismissed,
}
const FRONTS: usize = 12;

const fn s(seconds: u64) -> Duration { Duration::from_secs(seconds) }

/// The longest the launch window covers each, over the whole launch. The ordinary limits are shorter and come first:
/// these are for when they fail. `hold` is the delay chosen in Settings.
fn most(front: Front, hold: Duration) -> Option<Duration> {
    Some(match front {
        Front::Busy => return None,
        Front::Waiting => s(600),
        Front::Behind => s(120),
        Front::Turning => s(15),
        Front::Loading => s(180),
        Front::Unseen => hold + s(10),
        Front::Shown => s(5),
        Front::Framed => s(25),
        Front::Unsure => s(45),
        Front::Whole => s(15),
        Front::Small => s(180),
        Front::Dismissed => Duration::from_millis(1500),
    })
}

/// All of them together, without what waits for the player or for a download.
const WHOLE: Duration = s(900);
/// Nobody has looked after the launch window for this long; and before its watch has started, while the game is prepared.
const STILL: Duration = s(20);
const STARTING: Duration = s(120);
/// The game's own sound at the launch is heard to its end, and for no longer than this in all.
const SOUND: Duration = s(35);
/// How many times it can come back after a game that was given has closed (one program that starts another).
const AGAIN: u8 = 3;
/// How many times it can come back within a second of having gone: more than this is a flicker.
const QUICK: u8 = 6;
/// A PC that slept, or a thread that was late, has not kept the player waiting.
const LONGEST_STEP: Duration = Duration::from_millis(250);

#[derive(Clone, Copy, Debug, PartialEq, Eq)]
pub(super) enum Why { Limit(Front), TooLong, NobodyLooks, TooOften }

pub(super) struct Gate {
    covered: bool,
    given: Option<Who>,
    over: Option<Why>,
    spent: [Duration; FRONTS],
    all: Duration,
    sound: Duration,
    still: Duration,
    begun: bool,
    away: Option<Duration>,
    again: u8,
    quick: u8,
}

impl Gate {
    pub(super) const fn new() -> Self {
        Self { covered: false, given: None, over: None, spent: [Duration::ZERO; FRONTS], all: Duration::ZERO, sound: Duration::ZERO,
            still: Duration::ZERO, begun: false, away: None, again: 0, quick: 0 }
    }

    /// Asked by the launch window before it shows, every time. `there`: the game that was given is still on the screen.
    pub(super) fn rise(&mut self, there: impl FnOnce(Who) -> bool) -> bool {
        if self.over.is_some() { return false; }
        if self.covered { return true; }
        if let Some(who) = self.given {
            if there(who) { return false; }
            self.given = None;
            self.again += 1;
            if self.again > AGAIN { self.over = Some(Why::TooOften); return false; }
        }
        if self.away.is_some_and(|away| away < s(1)) {
            self.quick += 1;
            if self.quick > QUICK { self.over = Some(Why::TooOften); return false; }
        }
        self.covered = true;
        true
    }

    /// Whether it could still come up, for who closes a panel over a launch.
    pub(super) fn may_rise(&self, there: impl FnOnce(Who) -> bool) -> bool {
        self.over.is_none() && (self.covered || self.given.is_none_or(|who| !there(who)))
    }

    /// The launch window is no longer there.
    pub(super) fn fell(&mut self) {
        if self.covered { self.away = Some(Duration::ZERO); }
        self.covered = false;
    }

    /// The player begins to see this game.
    pub(super) fn give(&mut self, who: Who) { self.given = Some(who); }

    /// The watch of the launch has gone round once more.
    pub(super) fn beat(&mut self) { self.begun = true; self.still = Duration::ZERO; }

    pub(super) fn covered(&self) -> bool { self.covered }
    pub(super) fn over(&self) -> Option<Why> { self.over }

    /// Time goes by. An answer means that the launch window has to go now. `black`: the black layer of a page (prompt_backdrop.rs)
    /// is up, which covers the game just the same.
    pub(super) fn tick(&mut self, step: Duration, black: bool, front: Front, hold: Duration, sound: bool) -> Option<Why> {
        let step = step.min(LONGEST_STEP);
        if !self.covered && !black {
            if let Some(away) = self.away.as_mut() { *away = away.saturating_add(step); }
            return None;
        }
        if self.over.is_some() { return self.over; }
        self.still += step;
        // While the game's own sound plays, the clock of the limit over the game stands still: when the sound ends, the
        // ordinary way out has all its time, and this one is not already late.
        let heard = sound && self.sound < SOUND && !matches!(front, Front::Waiting | Front::Busy | Front::Behind | Front::Dismissed);
        if heard { self.sound += step; } else { self.spent[front as usize] += step; }
        let past = !heard && most(front, hold.min(s(5))).is_some_and(|most| self.spent[front as usize] >= most);
        if front != Front::Busy { self.all += step; }
        self.over = if self.still >= if self.begun { STILL } else { STARTING } { Some(Why::NobodyLooks) }
            else if self.all >= WHOLE { Some(Why::TooLong) }
            else if past { Some(Why::Limit(front)) }
            else { None };
        self.over
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    const ALL: [Front; FRONTS] = [Front::Waiting, Front::Busy, Front::Behind, Front::Turning, Front::Loading, Front::Unseen, Front::Shown,
        Front::Framed, Front::Unsure, Front::Whole, Front::Small, Front::Dismissed];
    const STEP: Duration = Duration::from_millis(100);
    const GAME: Who = Who { window: 7, pid: 40, birth: 9, emulator: false };

    /// What can happen, in any order: something in front for a while, the watch alive or stopped, a sound, the launch window
    /// put away or asked for, the game given or closed.
    #[derive(Clone, Copy, Debug)]
    enum Event { Front(Front, u32), Sound(bool), Watch(bool), Down, Given, Closed }

    /// A launch whose code does everything wrong: it asks for the launch window back at every step and never takes it away.
    /// Every promise is checked after every step.
    struct Trial { gate: Gate, alive: bool, given: bool, sound: bool, watch: bool, covered: [Duration; FRONTS], all: Duration, unwatched: Duration,
        rises: u32, shut: bool }

    impl Trial {
        fn new() -> Self {
            let mut gate = Gate::new();
            assert!(gate.rise(|_| panic!("nothing was given")), "the first time it shows");
            gate.beat();
            Self { gate, alive: true, given: false, sound: false, watch: true, covered: [Duration::ZERO; FRONTS], all: Duration::ZERO,
                unwatched: Duration::ZERO, rises: 1, shut: false }
        }

        fn ask(&mut self) {
            let (before, alive) = (self.gate.covered(), self.alive);
            let could = self.gate.may_rise(|_| alive);
            let up = self.gate.rise(|who| { assert_eq!(who, GAME); alive });
            assert!(could || !up, "a panel was told that it does not come back");
            if before { return; }
            if up { self.rises += 1; }
            assert!(!(up && self.given && self.alive), "it came back over a game the player already had");
            assert!(!(up && self.shut), "it came back after it was taken away for good");
            if up { self.given = false; }
        }

        fn run(&mut self, event: Event, hold: Duration) {
            match event {
                Event::Sound(on) => self.sound = on,
                Event::Watch(on) => self.watch = on,
                Event::Down => self.gate.fell(),
                Event::Given => { self.gate.give(GAME); self.gate.fell(); self.given = true; self.alive = true; }
                Event::Closed => self.alive = false,
                Event::Front(front, steps) => for _ in 0..steps {
                    self.ask();
                    if self.watch { self.gate.beat(); self.unwatched = Duration::ZERO; }
                    let covered = self.gate.covered();
                    let told = self.gate.tick(STEP, false, front, hold, self.sound);
                    if covered {
                        self.covered[front as usize] += STEP;
                        if front != Front::Busy { self.all += STEP; }
                        self.unwatched += STEP;
                    }
                    if let Some(why) = told {
                        assert!(covered);
                        match why {
                            Why::Limit(which) => assert!(which == front && self.covered[front as usize] >= most(front, hold).unwrap(), "too early"),
                            Why::TooLong => assert!(self.all >= WHOLE),
                            Why::NobodyLooks => assert!(self.unwatched >= STILL, "too early"),
                            Why::TooOften => unreachable!("told by rise()"),
                        }
                        self.shut = true;
                        self.gate.fell();
                    }
                    self.promises(hold);
                },
            }
            if self.gate.over().is_some() { self.shut = true; }
        }

        fn promises(&self, hold: Duration) {
            for front in ALL {
                if let Some(most) = most(front, hold) {
                    let sound = if matches!(front, Front::Waiting | Front::Behind | Front::Dismissed) { Duration::ZERO } else { SOUND };
                    assert!(self.covered[front as usize] <= most + sound + STEP, "{front:?} covered for {:?}", self.covered[front as usize]);
                }
            }
            assert!(self.all <= WHOLE + STEP);
            assert!(self.unwatched <= STILL + STEP);
        }
    }

    fn events() -> Vec<Event> {
        let mut events = vec![Event::Sound(true), Event::Sound(false), Event::Watch(false), Event::Watch(true), Event::Down, Event::Given, Event::Closed];
        for front in ALL { for steps in [2, 16, 70] { events.push(Event::Front(front, steps)); } }
        events
    }

    fn try_all(depth: usize, path: &mut Vec<Event>, events: &[Event], tried: &mut u64) {
        if depth == 0 {
            let mut trial = Trial::new();
            for event in path.iter() { trial.run(*event, s(1)); }
            // And then the worst of all: the game there, its picture shown, for a minute.
            trial.run(Event::Front(Front::Shown, 600), s(1));
            assert!(!trial.gate.covered(), "{path:?}");
            *tried += 1;
            return;
        }
        for event in events { path.push(*event); try_all(depth - 1, path, events, tried); path.pop(); }
    }

    /// Every order of three events here; work\prova-schermo\cancello.rs goes further.
    #[test]
    fn in_any_order_of_events_the_promises_are_kept() {
        let mut tried = 0;
        try_all(3, &mut Vec::new(), &events(), &mut tried);
        assert_eq!(tried, 43u64.pow(3));
    }

    /// Long launches at random, from a fixed seed.
    #[test]
    fn in_long_launches_the_promises_are_kept() {
        let mut seed = 0x9E37_79B9_7F4A_7C15u64;
        let mut next = |of: usize| { seed ^= seed << 13; seed ^= seed >> 7; seed ^= seed << 17; (seed % of as u64) as usize };
        let events = events();
        for _ in 0..2_000 {
            let mut trial = Trial::new();
            let hold = s(next(6) as u64);
            for _ in 0..60 {
                let event = events[next(events.len())];
                trial.run(match event { Event::Front(front, _) => Event::Front(front, 1 + next(400) as u32), other => other }, hold);
            }
            assert!(trial.rises <= 1 + 60 + u32::from(QUICK) + u32::from(AGAIN), "it came back {} times", trial.rises);
        }
    }

    #[test]
    fn a_game_with_nothing_wrong_is_never_uncovered_early() {
        let mut gate = Gate::new();
        assert!(gate.rise(|_| false));
        // Two minutes of a store's program, a long loading and a second of the picture: nothing for this file to say.
        for (front, steps) in [(Front::Waiting, 1200), (Front::Small, 600), (Front::Loading, 1200), (Front::Shown, 45)] {
            for _ in 0..steps { gate.beat(); assert_eq!(gate.tick(STEP, false, front, s(2), false), None); }
        }
        // A question of Steam's can stay open for an hour.
        for _ in 0..36_000 { gate.beat(); assert_eq!(gate.tick(STEP, false, Front::Busy, s(2), false), None); }
        // The PC slept for a night.
        gate.beat();
        assert_eq!(gate.tick(s(30_000), false, Front::Waiting, s(2), false), None);
    }

    /// ARC Raiders has ten seconds of sound, and its picture comes long before the end of it.
    #[test]
    fn after_the_sound_the_ordinary_way_out_still_has_its_time() {
        let mut gate = Gate::new();
        assert!(gate.rise(|_| false));
        for step in 0..100 { gate.beat(); assert_eq!(gate.tick(STEP, false, Front::Shown, s(2), true), None, "{step}"); }
        for step in 0..45 { gate.beat(); assert_eq!(gate.tick(STEP, false, Front::Shown, s(2), false), None, "{step}"); }
        for _ in 0..5 { gate.tick(STEP, false, Front::Shown, s(2), false); }
        assert_eq!(gate.over(), Some(Why::Limit(Front::Shown)));
        assert!(!gate.may_rise(|_| false));
    }

    #[test]
    fn a_black_layer_over_the_game_counts_as_the_launch_window() {
        let mut gate = Gate::new();
        let mut steps = 0;
        while gate.tick(STEP, true, Front::Shown, s(2), false).is_none() { gate.beat(); steps += 1; assert!(steps < 60); }
        assert_eq!(gate.over(), Some(Why::Limit(Front::Shown)));
        assert!(!gate.rise(|_| false));
    }

    #[test]
    fn a_program_that_starts_another_is_covered_again_but_not_for_ever() {
        let mut gate = Gate::new();
        for time in 0..=AGAIN {
            assert!(gate.rise(|_| false), "{time}");
            gate.give(GAME);
            gate.fell();
            assert!(!gate.rise(|_| true));
            for _ in 0..20 { gate.tick(STEP, false, Front::Waiting, s(2), false); }
        }
        assert!(!gate.rise(|_| false));
        assert_eq!(gate.over(), Some(Why::TooOften));
    }
}
