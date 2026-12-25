//! Core 3.3.0: the Ubisoft sign-in for direct downloads, in Windows' Credential Manager and nowhere else.
//!
//! Aster 1.2 keeps it in user.json (`accounts.ubisoft_session`, sealed for this Windows user). In Core the field only holds
//! it in memory: it is never written to that file any more, so it can't reach a copy of it, a backup or a tour report
//! either. One found in the file (Aster signed in before) moves here once and is taken out of the file and of Core's own
//! copies of it (`user.json.prev`, `user-copies`).
//!
//! It is longer than the 2,560 bytes one entry holds, so it is kept in numbered parts, in two sets: a new one is written
//! whole to the set not in use, and only then does the head entry point at it (direct_rules.rs `head`). A write that stops
//! halfway leaves the old sign-in as it was. Never logged.

use std::path::Path;
use std::sync::atomic::{AtomicBool, Ordering};

use super::direct_rules::{check, head, other_set, read_head, split_parts, MAX_PARTS};
use super::vault;

const HEAD: &str = "ubisoft-session";
const FIELD: &str = "ubisoftSession";

/// The sign-in was looked for in this run. Not while the store is switched off (store_switch.rs).
static LOOKED: AtomicBool = AtomicBool::new(false);

/// Tests and an isolated profile have their own folder: his sign-in is no part of them.
fn his(dir: &Path) -> bool { dir == crate::paths::get().data() && crate::isolated_data_dir().is_none() }

fn part(set: char, number: usize) -> String { format!("{HEAD}-{set}{number}") }

/// The sign-in, whole, or nothing.
pub fn read() -> Option<String> {
    let (set, count, sum) = read_head(&vault::get_held(HEAD)?)?;
    let text = (1..=count).map(|number| vault::get_held(&part(set, number))).collect::<Option<String>>()?;
    (check(&text) == sum).then_some(text)
}

/// Keeps a new sign-in in place of the last one.
pub fn keep(text: &str) -> Result<(), String> {
    const FAILED: &str = "Couldn't save the Ubisoft sign-in in Windows' Credential Manager";
    if text.trim().is_empty() { return forget(); }
    let parts = split_parts(text);
    if parts.len() > MAX_PARTS { return Err(FAILED.into()); }
    let old = vault::get_held(HEAD).as_deref().and_then(read_head).map(|(set, _, _)| set);
    let set = other_set(old);
    for (index, value) in parts.iter().enumerate() {
        if vault::set_held(&part(set, index + 1), value).is_err() {
            clear(set);
            return Err(FAILED.into());
        }
    }
    if vault::set_held(HEAD, &head(set, text)).is_err() {
        clear(set);
        return Err(FAILED.into());
    }
    if let Some(old) = old { clear(old); }
    Ok(())
}

/// Signed out: the head first, so nothing half-removed is ever read.
pub fn forget() -> Result<(), String> {
    vault::set_held(HEAD, "")?;
    clear('a');
    clear('b');
    Ok(())
}

fn clear(set: char) {
    for number in 1..=MAX_PARTS { let _ = vault::set_held(&part(set, number), ""); }
}

/// store.rs `AppState::load`, once a run, with what user.json held: fills in the sign-in, moving one still in the file here
/// first. True when the file has to be written again without it.
pub fn load(dir: &Path, held: &mut String) -> bool {
    if !his(dir) { return false; }
    // Ubisoft switched off: the sign-in isn't even read. One Aster left in the file still moves, or the next save would lose it.
    let shown = super::store_switch::shows("ubisoft");
    if !shown && held.is_empty() { return false; }
    LOOKED.store(shown, Ordering::Release);
    let from_file = std::mem::take(held);
    let kept = read();
    if !from_file.is_empty() && kept.is_none() {
        if let Err(error) = keep(&from_file) {
            // Used for this run. The file keeps it only until Core next saves; after that he signs in again.
            crate::log::warn(&format!("[core:direct] the Ubisoft sign-in is still in the user file: {error}"));
            *held = from_file;
            return false;
        }
        crate::log::info("[core:direct] the Ubisoft sign-in moved to Windows' Credential Manager");
        *held = from_file;
    } else {
        *held = kept.unwrap_or_default();
        if from_file.is_empty() { return false; }
    }
    scrub_copies(dir);
    if !shown { held.clear(); }
    true
}

/// Ubisoft was switched on in this run: its sign-in, if he has one, is read now, once.
pub fn wake(state: &crate::store::AppState) {
    if !his(state.dir()) || LOOKED.swap(true, Ordering::AcqRel) { return; }
    let Some(kept) = read() else { return };
    let mut user = state.user.lock().unwrap_or_else(|error| error.into_inner());
    if user.accounts.ubisoft_session.is_empty() { user.accounts.ubisoft_session = kept; }
}

/// Takes the field out of Core's own copies of user.json. Everything else in them stays as it was.
fn scrub_copies(dir: &Path) {
    let dated = std::fs::read_dir(dir.join("user-copies")).into_iter().flatten().flatten().map(|entry| entry.path())
        .filter(|path| path.extension().is_some_and(|ending| ending == "json"));
    for path in dated.chain([dir.join("user.json.prev")]) {
        let Ok(bytes) = std::fs::read(&path) else { continue };
        let Ok(mut value) = serde_json::from_slice::<serde_json::Value>(&bytes) else { continue };
        if !take_out(&mut value) { continue; }
        let Ok(clean) = serde_json::to_vec(&value) else { continue };
        let temp = path.with_extension("core-tmp");
        if std::fs::write(&temp, clean).and_then(|()| std::fs::rename(&temp, &path)).is_err() {
            let _ = std::fs::remove_file(&temp);
            crate::log::warn("[core:direct] a copy of the user file still holds the old Ubisoft sign-in (sealed)");
        }
    }
}

fn take_out(value: &mut serde_json::Value) -> bool {
    value.get_mut("accounts").and_then(serde_json::Value::as_object_mut).is_some_and(|accounts| accounts.remove(FIELD).is_some())
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn a_copy_loses_only_the_sign_in() {
        let mut value = serde_json::json!({ "accounts": { "ubisoftSession": "dpapi:x", "retroUser": "v" }, "settings": { "sounds": true } });
        assert!(take_out(&mut value) && !take_out(&mut value));
        assert_eq!(value, serde_json::json!({ "accounts": { "retroUser": "v" }, "settings": { "sounds": true } }));
        assert!(!take_out(&mut serde_json::json!({})));
    }

    #[test]
    fn the_user_file_never_holds_the_sign_in() {
        let mut user = crate::store::UserData::default();
        user.accounts.ubisoft_session = "{\"ticket\":\"secret-ticket\"}".into();
        let text = serde_json::to_string(&user).unwrap();
        assert!(!text.contains("ubisoftSession") && !text.contains("secret-ticket"));
        // One an earlier version left there is still read, to be moved.
        let old: crate::store::UserData = serde_json::from_str(r#"{"accounts":{"ubisoftSession":"plain"}}"#).unwrap();
        assert_eq!(old.accounts.ubisoft_session, "plain");
    }
}
