//! Pages of the stores' own programs that come and go by themselves during a launch.
//! Andrea, 28 Dec: during the launch window only what needs the player is shown, a sign-in first of all, and
//! once it is done the launch window comes back. Battle.net signed in by itself and then showed its whole client on
//! every launch, the EA app its library; the sign-in of Epic, GOG and Amazon was never shown at all.
//! Ubisoft Connect and the small windows of the EA app have rules of their own (launch_curtain.rs).
use super::*;

#[derive(Clone, Copy, Debug, PartialEq)]
enum Page { SignIn, BattleNet, EaLibrary, Store, RockstarSignIn, Rockstar }

/// With the game's program running, its client in front has nothing to ask. Never for longer than this.
const LONGEST: Duration = Duration::from_secs(90);

impl Page {
    fn signs_in(self) -> bool { matches!(self, Page::SignIn | Page::RockstarSignIn) }

    /// Nothing is looked at before this. Battle.net's automatic sign-in was gone in under four seconds. Rockstar's took eight at
    /// most in six launches of Andrea's, and seven to nine more went by before it started the game.
    fn settles(self) -> Duration {
        Duration::from_secs(match self { Page::SignIn => 6, Page::BattleNet | Page::EaLibrary => 5, Page::Store => 10,
            Page::RockstarSignIn => 9, Page::Rockstar => 12 })
    }

    /// After this long the page is taken for a question.
    fn patience(self) -> Duration {
        Duration::from_secs(match self { Page::SignIn => 6, Page::BattleNet => 20, Page::EaLibrary => 12, Page::Store => 45,
            Page::RockstarSignIn => 9, Page::Rockstar => 20 })
    }
}

pub(super) fn store_client(name: &str) -> bool {
    matches!(name, "epicgameslauncher.exe" | "galaxyclient.exe" | "amazon games.exe")
}

/// The window a game's engine opens to say that the game crashed.
pub(super) fn crash_page(name: &str) -> bool {
    ["crashreport", "crashhandler"].iter().any(|part| name.contains(part))
}

/// Programs that draw their pages without any control Windows knows.
pub(super) fn draws_its_own(name: &str) -> bool { ubisoft_ui(name) || store_client(name) || crash_page(name) }

/// `shown`: another page of the same program is already in front of the player, who may have opened this one.
fn page_of(name: &str, title: &str, ea_library: bool, shown: bool) -> Option<Page> {
    let title = title.trim().to_lowercase();
    if name == "battle.net.exe" && sign_in_title(&title) { return Some(Page::SignIn); }
    if name == "socialclubhelper.exe" && sign_in_title(&title) { return Some(Page::RockstarSignIn); }
    if shown { return None; }
    match name {
        "socialclubhelper.exe" if title == "rockstar games launcher" => Some(Page::Rockstar),
        "battle.net.exe" if title == "battle.net" => Some(Page::BattleNet),
        "eadesktop.exe" if ea_library => Some(Page::EaLibrary),
        _ => store_client(name).then_some(Page::Store),
    }
}

fn stays_under(page: Page, there: Duration, game_alive: impl FnOnce() -> bool, asks: impl FnOnce() -> bool) -> bool {
    if there < page.settles() { return true; }
    if page.signs_in() { return false; }
    // Rockstar's launcher starts the game's program and can still ask something, about the saves for one: a field to write in is
    // never kept under the launch window.
    if there < LONGEST && game_alive() { return page != Page::Rockstar || !asks(); }
    !asks() && there < page.patience()
}

struct Seen { window: isize, pid: u32, serial: u64, page: Page, since: Instant, looked: Instant, shown: bool, alive: Option<(Instant, bool)> }
static SEEN: Mutex<Vec<Seen>> = Mutex::new(Vec::new());
const FRESH: Duration = Duration::from_secs(2);

/// Whether this page stays under the launch screen. Only for a window already tied to this launch.
pub(super) fn waits(target: &Target, hwnd: HWND, pid: u32, name: &str) -> bool {
    let (now, serial) = (Instant::now(), LATEST_LAUNCH.load(Ordering::Acquire));
    let mut seen = SEEN.lock().unwrap_or_else(|e| e.into_inner());
    seen.retain(|page| page.serial == serial && unsafe { IsWindow(page.window as HWND) } != 0);
    let known = seen.iter().position(|page| page.window == hwnd as isize && page.pid == pid);
    // Once shown it stays shown for this launch.
    if known.is_some_and(|at| seen[at].shown) { return false; }
    let shown = seen.iter().any(|page| page.pid == pid && page.shown && !page.page.signs_in());
    let Some(page) = page_of(name, &crate::launcher::window_title(hwnd), name == "eadesktop.exe" && connect_home(hwnd), shown)
        else { return false };
    if !page.signs_in() && interactive_window(hwnd) { return false; }
    let at = match known {
        Some(at) if seen[at].page == page && now.saturating_duration_since(seen[at].looked) <= FRESH => at,
        _ => {
            if let Some(at) = known { seen.swap_remove(at); }
            seen.push(Seen { window: hwnd as isize, pid, serial, page, since: now, looked: now, shown: false, alive: None });
            crate::log::info(&format!("launch: a page of {name} is held under the launch screen ({page:?})"));
            seen.len() - 1
        }
    };
    let entry = &mut seen[at];
    entry.looked = now;
    let there = now.saturating_duration_since(entry.since);
    let alive = &mut entry.alive;
    let under = stays_under(page, there, || match *alive {
        Some((at, answer)) if now.saturating_duration_since(at) < FRESH => answer,
        _ => { 
            // Rockstar's own starter lives in the game's folder and is there from the first moment: it is not the game.
            let answer = if page == Page::Rockstar { own_process_alive(target, clients::launcher_image) } else { game_process_alive(target) };
            *alive = Some((now, answer)); answer }
    }, || asks_for_text(hwnd));
    if !under {
        entry.shown = true;
        crate::log::info(&format!("launch: a page of {name} is shown after {} s ({page:?})", there.as_secs()));
    }
    under
}

pub(super) fn held(hwnd: HWND) -> bool {
    SEEN.lock().unwrap_or_else(|e| e.into_inner()).iter()
        .any(|page| page.window == hwnd as isize && !page.shown && page.looked.elapsed() < FRESH)
}

/// The client is at work: the minute an empty launch gets does not run meanwhile.
pub(super) fn held_any() -> bool {
    SEEN.lock().unwrap_or_else(|e| e.into_inner()).iter().any(|page| !page.shown && page.looked.elapsed() < FRESH)
}

/// A Battle.net that was closed only opens when it is asked for a game: the game has to be asked for again once its
/// client is up, five seconds after its page as Playnite does. Once for each launch, and never with the game running.
pub(super) fn battle_net_wants_the_launch_again(target: &Target) -> bool {
    static ASKED: AtomicU64 = AtomicU64::new(0);
    let serial = LATEST_LAUNCH.load(Ordering::Acquire);
    if ASKED.load(Ordering::Acquire) == serial { return false; }
    let ready = SEEN.lock().unwrap_or_else(|e| e.into_inner()).iter().any(|page| page.page == Page::BattleNet && !page.shown
        && page.serial == serial && page.looked.elapsed() < FRESH && page.since.elapsed() >= Page::BattleNet.settles()
        && live_process_creation(page.pid).is_some_and(|birth| birth >= target.configuration_since));
    if !ready { return false; }
    ASKED.store(serial, Ordering::Release);
    !game_process_alive(target)
}

/// A field to write in, or for a password, waits in this window. What it holds is never read.
pub(super) fn asks_for_text(hwnd: HWND) -> bool {
    static LAST: Mutex<Vec<(isize, Instant, bool)>> = Mutex::new(Vec::new());
    let now = Instant::now();
    let mut last = LAST.lock().unwrap_or_else(|e| e.into_inner());
    last.retain(|(_, at, _)| now.saturating_duration_since(*at) < Duration::from_millis(700));
    if let Some((_, _, found)) = last.iter().find(|(window, _, _)| *window == hwnd as isize) { return *found; }
    let found = crate::window_log::writing_cursor_shown(hwnd as isize)
        || crate::external_keyboard::text_field_focused(hwnd as isize).unwrap_or(false);
    last.push((hwnd as isize, now, found));
    found
}

#[test]
fn a_clients_own_pages_are_told_from_the_ones_the_player_opened() {
    assert_eq!(page_of("battle.net.exe", "Accesso a Battle.net", false, false), Some(Page::SignIn));
    assert_eq!(page_of("battle.net.exe", "Battle.net", false, false), Some(Page::BattleNet));
    assert_eq!(page_of("battle.net.exe", "Battle.net", false, true), None, "opened from a client already shown");
    assert_eq!(page_of("battle.net.exe", "Impostazioni Battle.net", false, false), None);
    assert_eq!(page_of("eadesktop.exe", "EA", true, false), Some(Page::EaLibrary));
    assert_eq!(page_of("eadesktop.exe", "EA", false, false), None, "the small windows have their own rule");
    assert_eq!(page_of("epicgameslauncher.exe", "Epic Games Launcher", false, false), Some(Page::Store));
    assert_eq!(page_of("upc.exe", "Ubisoft Connect", false, false), None);
    assert_eq!(page_of("socialclubhelper.exe", "Rockstar Games - Accedi", false, false), Some(Page::RockstarSignIn));
    assert_eq!(page_of("socialclubhelper.exe", "Rockstar Games Launcher", false, false), Some(Page::Rockstar));
    assert_eq!(page_of("socialclubhelper.exe", "Rockstar Games Launcher", false, true), None);
}

#[test]
fn a_clients_page_is_held_while_it_works_and_never_for_good() {
    let s = Duration::from_secs;
    let (yes, no) = (|| true, || false);
    let never = || -> bool { panic!("looked too early") };
    // Battle.net signs in by itself in under four seconds; one that waits for the player, or its contract, is shown.
    assert!(stays_under(Page::SignIn, s(4), never, never));
    assert!(!stays_under(Page::SignIn, s(6), never, never));
    // The Saboteur: the EA library was there for six seconds.
    assert!(stays_under(Page::EaLibrary, s(6), no, no));
    assert!(!stays_under(Page::EaLibrary, s(12), no, no));
    assert!(stays_under(Page::BattleNet, s(30), yes, never), "the game is loading");
    assert!(!stays_under(Page::BattleNet, s(90), never, no));
    assert!(!stays_under(Page::Store, s(10), no, yes), "a sign-in");
    // Red Dead Redemption 2: signed in after four seconds, the game's program eight seconds later, its window at twenty-three.
    assert!(stays_under(Page::RockstarSignIn, s(8), never, never) && !stays_under(Page::RockstarSignIn, s(9), never, never));
    assert!(stays_under(Page::Rockstar, s(11), never, never) && stays_under(Page::Rockstar, s(23), yes, no));
    assert!(!stays_under(Page::Rockstar, s(23), yes, yes), "it asks while the game's program is there");
    assert!(!stays_under(Page::Rockstar, s(12), no, yes) && !stays_under(Page::Rockstar, s(20), no, no), "a question about the saves");
    assert!(stays_under(Page::Store, s(44), no, no) && !stays_under(Page::Store, s(45), no, no));
}

#[test]
fn a_crash_page_is_never_a_splash() {
    assert!(crash_page("crashreportclient.exe") && crash_page("unitycrashhandler64.exe"));
    assert!(!crash_page("crashbandicoot4.exe") && !crash_page("game.exe"));
}
