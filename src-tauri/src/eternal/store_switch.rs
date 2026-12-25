//! Core 3.3.0: a store he doesn't use is off and hidden, whole. His words, 24 Dec 2026: "I don't ever use ubisoft", and, asked
//! which other store he never uses, "EA". Both start off; each has one switch (Settings › Library › Stores that start off).
//!
//! - **The switch** is Aster's own per-store one (`settings.sources.ubisoft`, `.ea`), which Aster reads only for the library
//!   scan. For the stores in `WHOLE` it takes out everything: games, tabs, accounts, setup, downloads, updates, sign-ins.
//!   Every other store's switch means what it does in Aster. A new store here: `WHOLE`, `switch`, and the page's list
//!   (src/eternal/storeSwitchRules.ts).
//! - **The store is a source; its launcher is a partner.** Nothing here is asked on the way a Steam, Epic, GOG or Xbox game
//!   starts, plays, suspends or closes with the EA app or Ubisoft Connect: launch_clients.rs, launch_curtain.rs, launcher.rs,
//!   launcher_windows.rs, epic_install.rs and eternal/warp*.rs go by the game's folder and the programs, never by the switch
//!   (storeSwitch.test.mjs fails if one of them asks).
//! - **Nothing is deleted**: favourites, play time, saves, art, what Core installed and the sign-ins stay, and come back with
//!   the switch.
//! - **Once**: settings from before 3.3.0 (`sources.settled` missing) get both off at their first start; his later choice
//!   stays. The mark sits beside the switches, so it goes wherever they go (backups, restore points).

use std::sync::atomic::{AtomicU8, Ordering};

use tauri::{AppHandle, Manager};

use crate::store::{AppState, Sources};

/// The stores whose switch takes out everything of theirs.
pub const WHOLE: [&str; 2] = ["ubisoft", "ea"];

fn switch(sources: &Sources, store: &str) -> Option<bool> {
    match store { "ubisoft" => Some(sources.ubisoft), "ea" => Some(sources.ea), _ => None }
}

/// This store is off, so nothing of it may show, by these settings.
pub fn hidden(sources: &Sources, store: &str) -> bool { switch(sources, store) == Some(false) }

/// The same for places that can't lock the settings, one bit for each of `WHOLE` that is on. None until they are read.
static SHOWN: AtomicU8 = AtomicU8::new(0);

fn bits(sources: &Sources) -> u8 {
    WHOLE.iter().enumerate().filter(|(_, store)| !hidden(sources, store)).fold(0, |bits, (at, _)| bits | 1 << at)
}

fn shown_in(bits: u8, id: &str) -> bool {
    let store = id.split(':').next().unwrap_or_default();
    WHOLE.iter().position(|whole| *whole == store).is_none_or(|at| bits & 1 << at != 0)
}

/// Whether this store, or the store of this game id, may show and do anything. Takes no lock.
pub fn shows(id: &str) -> bool { shown_in(SHOWN.load(Ordering::Acquire), id) }

/// Changes whenever a store is switched on or off (library/watch.rs).
pub fn mark() -> u8 { SHOWN.load(Ordering::Acquire) }

/// Whatever was just read or saved is what `shows` answers by (store.rs: the load and both saves).
pub fn note(sources: &Sources) {
    let now = bits(sources);
    let before = SHOWN.swap(now, Ordering::AcqRel);
    if before == now { return; }
    let off: Vec<&str> = WHOLE.into_iter().filter(|store| !shown_in(now, store)).collect();
    crate::log::info(&format!("[core:stores] switched off: {}", if off.is_empty() { "none".into() } else { off.join(", ") }));
    crate::library::watch::wake();
}

fn settle(sources: &mut Sources) {
    if sources.settled { return; }
    sources.ubisoft = false;
    sources.ea = false;
    sources.settled = true;
}

/// store.rs `AppState::load`, on the settings just read.
pub fn at_start(sources: &mut Sources) {
    settle(sources);
    note(sources);
}

/// Settings coming back from a backup: one made before 3.3.0 says nothing about these stores (both were simply on), so what
/// he has now stays.
pub fn restored(mut sources: Sources, now: &Sources) -> Sources {
    if !sources.settled {
        sources.ubisoft = now.ubisoft;
        sources.ea = now.ea;
        sources.settled = true;
    }
    sources
}

/// After his settings changed: a store that is on has its sign-in read, and what Core was still doing for one that is off
/// rests. A new Ubisoft download pauses with its files; an install or update Core only followed in the store's own app goes
/// on there, unwatched. A Ubisoft update or file check already at work ends first (they can't pause). Call it with no lock held.
pub fn after_save(app: &AppHandle) {
    if shows("ubisoft") { super::ubisoft_session::wake(&app.state::<AppState>()); }
    if WHOLE.iter().all(|store| shows(store)) { return; }
    for row in super::download_queue::snapshot().line {
        if !shows(&row.id) && row.state != super::download_queue::State::Held { super::download_queue::pause(&row.id); }
    }
    crate::external_installs::stop_hidden(app);
}

#[cfg(test)]
mod tests {
    use super::*;

    fn from_3_2_0() -> Sources {
        serde_json::from_str(r#"{"steam":true,"epic":true,"gog":false,"xbox":true,"ubisoft":true,"amazon":true,"ea":true,"battlenet":true,"itch":true}"#).unwrap()
    }

    #[test]
    fn a_new_core_starts_without_ubisoft_and_ea_and_keeps_the_rest() {
        let fresh = Sources::default();
        assert!(!fresh.ubisoft && !fresh.ea && fresh.settled);
        assert!(fresh.steam && fresh.epic && fresh.gog && fresh.xbox && fresh.amazon && fresh.battlenet);
    }

    #[test]
    fn an_update_turns_both_off_once_and_his_later_choice_stays() {
        let mut sources = from_3_2_0();
        assert!(!sources.settled && sources.ubisoft && sources.ea);
        settle(&mut sources);
        assert!(!sources.ubisoft && !sources.ea && sources.settled);
        assert!(sources.steam && sources.epic && !sources.gog, "every other store stays as he had it");
        // He turns EA on: written, read again at the next start, still on.
        sources.ea = true;
        let mut again: Sources = serde_json::from_str(&serde_json::to_string(&sources).unwrap()).unwrap();
        settle(&mut again);
        assert!(again.ea && !again.ubisoft);
    }

    #[test]
    fn only_the_two_stores_are_ever_hidden() {
        let mut sources = Sources { steam: false, epic: false, gog: false, xbox: false, amazon: false, battlenet: false, itch: false, ..Sources::default() };
        for store in ["steam", "epic", "gog", "xbox", "amazon", "battlenet", "itch", "custom", ""] { assert!(!hidden(&sources, store), "{store}"); }
        assert!(hidden(&sources, "ubisoft") && hidden(&sources, "ea"));
        sources.ubisoft = true;
        assert!(!hidden(&sources, "ubisoft") && hidden(&sources, "ea"));
    }

    #[test]
    fn the_lock_free_answer_says_the_same_for_stores_and_game_ids() {
        for (ubisoft, ea) in [(false, false), (true, false), (false, true), (true, true)] {
            let sources = Sources { ubisoft, ea, ..Sources::default() };
            let bits = bits(&sources);
            assert_eq!((shown_in(bits, "ubisoft"), shown_in(bits, "ubisoft:46")), (ubisoft, ubisoft));
            assert_eq!((shown_in(bits, "ea"), shown_in(bits, "ea:Origin.OFR.50.0001")), (ea, ea));
            for id in ["steam:1222670", "epic:abc", "gog:1", "custom:ea", "easy", ""] { assert!(shown_in(bits, id), "{id}"); }
        }
    }

    #[test]
    fn a_backup_from_before_brings_neither_back_and_one_from_after_brings_his_choice() {
        let now = Sources { ea: true, ..Sources::default() };
        let old = restored(from_3_2_0(), &now);
        assert!(old.ea && !old.ubisoft && old.settled && !old.gog);
        let chosen = restored(Sources { ubisoft: true, ..Sources::default() }, &now);
        assert!(chosen.ubisoft && !chosen.ea);
    }
}
