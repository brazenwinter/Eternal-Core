//! What Core remembers about save syncing, in its own file (%LOCALAPPDATA%\Core\Saves\sync.json): RomM's id for this
//! PC (the device), the restore point made before the first sync, and per game the save both sides last agreed on, his
//! choice, and a question waiting for him. No token, no save contents. Written the settings-safe way
//! (settings_guard.rs's rules): loaded before any write, written through a temporary file and a rename, the previous copy
//! kept as sync.json.prev, and never an emptied list over a full one.
//!
//! Core 3.5.0 (N0192 + N1322, his yes 27 Dec 9:49 PM, "a new RomM server starts fresh; the old game links are kept in a
//! backup"): the record names the server its ids belong to. When the RomM address changes, the old record is copied whole
//! to sync.server-<time>.json (kept for good, never deleted), and Core starts fresh with the new server: no device id (it
//! registers again), and each game keeps only what is true on this PC (title, emulator, its save file) while RomM's id, the
//! agreed save, a waiting question and the sent list go. Nothing on either server and no save on this PC is touched.

use serde::{Deserialize, Serialize};
use std::collections::BTreeMap;
use std::path::{Path, PathBuf};
use std::sync::Mutex;

#[derive(Serialize, Deserialize, Clone, Debug, Default, PartialEq)]
#[serde(rename_all = "camelCase", default)]
pub struct Game {
    pub title: String,
    /// RomM's id for the game's file.
    pub rom_id: Option<u64>,
    /// The emulator preset that plays it on this PC.
    pub preset: String,
    /// The save file on this PC, once known (by rule, by RomM's file name, or seen changing while it played).
    pub file: Option<String>,
    pub baseline: Option<String>,
    pub baseline_at: i64,
    pub chosen: bool,
    /// A question waiting for him (rules::Question id) and when it came up.
    pub pending: Option<String>,
    pub pending_at: i64,
    /// The last thing that happened, for the Settings row ("Brought RomM's save down", time).
    pub last: String,
    pub last_at: i64,
    /// Core 3.1.0 (the Saves page): the saves this PC sent, oldest first, at most SENT_KEPT: its hash, when, and how long
    /// that session ran here. How the page tells "This TV · after 1 h 45 min" apart from a handheld's save.
    pub sent: Vec<SentSave>,
    /// When the game last started here (unix seconds), to measure the session.
    pub started_at: i64,
    /// Where the save in use came from, in words ("This TV", "Thor"), and when it was written there. None: not known.
    pub from: Option<String>,
    pub from_at: i64,
    /// Core 3.4.0 (code check 29): RomM sent a save that wasn't written here; nothing goes up by itself until they agree.
    pub unconfirmed: bool,
}

/// One save this PC sent to RomM.
#[derive(Serialize, Deserialize, Clone, Debug, Default, PartialEq)]
#[serde(rename_all = "camelCase", default)]
pub struct SentSave {
    pub hash: String,
    pub at: i64,
    /// Seconds played in the session that wrote it (0: not known).
    pub played: i64,
}

pub const SENT_KEPT: usize = 40;

impl Game {
    /// Notes a save this PC sent, keeping the newest SENT_KEPT.
    pub fn note_sent(&mut self, hash: &str, at: i64) {
        let played = if self.started_at > 0 && at > self.started_at && at - self.started_at < 24 * 3600 { at - self.started_at } else { 0 };
        self.sent.retain(|entry| entry.hash != hash);
        self.sent.push(SentSave { hash: hash.to_owned(), at, played });
        let extra = self.sent.len().saturating_sub(SENT_KEPT);
        self.sent.drain(..extra);
    }
    /// What this PC knows of a save it sent, by hash.
    pub fn sent_save(&self, hash: &str) -> Option<&SentSave> { self.sent.iter().rev().find(|entry| entry.hash == hash) }
}

#[derive(Serialize, Deserialize, Clone, Debug, Default, PartialEq)]
#[serde(rename_all = "camelCase", default)]
pub struct Memory {
    pub version: u32,
    /// RomM's id for this PC (POST /api/devices).
    pub device_id: Option<String>,
    /// The restore point made before the first sync (backup.rs, kind "before-sync"; kept for good).
    pub backup_point: Option<String>,
    pub games: BTreeMap<String, Game>,
    /// Core 3.5.0 (N0192 + N1322): the RomM address the ids above belong to (normalised: lower case, no trailing slash).
    /// None in a record from before 3.5.0: the first sync adopts the address in use, with nothing reset.
    pub server: Option<String>,
}

/// The address as the record keeps it: trimmed, lower case, no trailing slash.
pub fn normalise_server(address: &str) -> String { address.trim().trim_end_matches('/').to_ascii_lowercase() }

/// What a fresh start with a new server keeps of a game: only what is true on this PC.
fn fresh_game(game: &Game) -> Game {
    Game { title: game.title.clone(), preset: game.preset.clone(), file: game.file.clone(), last: game.last.clone(), last_at: game.last_at,
        ..Game::default() }
}

/// The record after a server change (pure, for the tests): the new server, no device, each game reduced to its PC facts.
pub fn fresh_for(before: &Memory, server: &str) -> Memory {
    Memory { version: 1, device_id: None, backup_point: before.backup_point.clone(),
        games: before.games.iter().map(|(id, game)| (id.clone(), fresh_game(game))).collect(), server: Some(server.to_owned()) }
}

/// Whether the record belongs to another server than `address` (an empty address or an unnamed record never does).
pub fn other_server(memory: &Memory, address: &str) -> bool {
    let now = normalise_server(address);
    !now.is_empty() && memory.server.as_deref().is_some_and(|kept| kept != now)
}

/// Core 3.5.0 (N0192 + N1322): called before every sync with the address in use. Same server: nothing. A record from
/// before 3.5.0: it adopts the address. Another server: the old record is copied whole to a backup first, and only once
/// that copy is on disk does Core start fresh. Answers false when the fresh start couldn't be made (nothing changed).
pub fn follow_server(address: &str) -> bool {
    let now = normalise_server(address);
    if now.is_empty() { return true; }
    let current = get();
    if current.server.is_none() {
        return change(|memory| memory.server = Some(now.clone()));
    }
    if !other_server(&current, address) { return true; }
    let Some(path) = file() else { return false };
    let stamp = crate::model::now();
    let backup = path.with_file_name(format!("sync.server-{stamp}.json"));
    if !write_backup(&backup, &current) {
        crate::log::warn("[core:saves] the RomM server changed, but the old record couldn't be backed up, so nothing was reset");
        return false;
    }
    let fresh = fresh_for(&current, &now);
    let mut loaded = LOADED.lock().unwrap_or_else(|e| e.into_inner());
    // The one write that may drop the device id: the old record is safe in its backup.
    if !write(&path, &fresh) {
        crate::log::warn("[core:saves] the RomM server changed; the fresh record couldn't be written, the old one stays");
        return false;
    }
    *loaded = Some(fresh);
    crate::log::info(&format!("[core:saves] the RomM server changed: starting fresh with it, the old game and device ids are kept in {}",
        backup.file_name().and_then(|name| name.to_str()).unwrap_or("a backup")));
    true
}

fn write_backup(path: &Path, memory: &Memory) -> bool {
    let Some(parent) = path.parent() else { return false };
    if std::fs::create_dir_all(parent).is_err() { return false; }
    let Ok(bytes) = serde_json::to_vec_pretty(memory) else { return false };
    let tmp = path.with_extension("json.tmp");
    std::fs::write(&tmp, bytes).is_ok() && std::fs::rename(&tmp, path).is_ok() && read(path).as_ref() == Some(memory)
}

static LOADED: Mutex<Option<Memory>> = Mutex::new(None);

pub fn folder() -> Option<PathBuf> {
    std::env::var_os("LOCALAPPDATA").map(|root| PathBuf::from(root).join("Core").join("Saves"))
}

fn file() -> Option<PathBuf> { folder().map(|dir| dir.join("sync.json")) }

fn read(path: &Path) -> Option<Memory> {
    let bytes = std::fs::read(path).ok()?;
    if bytes.len() > 16 * 1024 * 1024 { return None; }
    serde_json::from_slice(&bytes).ok()
}

/// The memory, loaded once from disk (or from the previous copy when the file can't be read).
pub fn get() -> Memory {
    let mut loaded = LOADED.lock().unwrap_or_else(|e| e.into_inner());
    if loaded.is_none() {
        let found = file().and_then(|path| read(&path).or_else(|| read(&path.with_extension("json.prev"))));
        *loaded = Some(found.unwrap_or(Memory { version: 1, ..Memory::default() }));
    }
    loaded.clone().unwrap_or_default()
}

/// Whether `next` may replace `before` on disk: never an emptied record over a full one.
pub fn may_replace(before: &Memory, next: &Memory) -> bool {
    !(next.games.is_empty() && !before.games.is_empty()) && !(next.device_id.is_none() && before.device_id.is_some())
        && !(next.backup_point.is_none() && before.backup_point.is_some())
}

/// Changes the memory and writes it. Answers false (and keeps the file) when the write was refused or failed.
pub fn change(edit: impl FnOnce(&mut Memory)) -> bool {
    let mut loaded = LOADED.lock().unwrap_or_else(|e| e.into_inner());
    if loaded.is_none() {
        drop(loaded);
        let _ = get();
        loaded = LOADED.lock().unwrap_or_else(|e| e.into_inner());
    }
    let before = loaded.clone().unwrap_or_default();
    let mut next = before.clone();
    edit(&mut next);
    next.version = 1;
    if next == before { return true; }
    if !may_replace(&before, &next) {
        crate::log::warn("[core:saves] not writing the sync record: it would drop what's kept");
        return false;
    }
    let Some(path) = file() else { return false };
    if write(&path, &next) {
        *loaded = Some(next);
        true
    } else {
        crate::log::warn("[core:saves] the sync record couldn't be written");
        false
    }
}

fn write(path: &Path, memory: &Memory) -> bool {
    let Some(parent) = path.parent() else { return false };
    if std::fs::create_dir_all(parent).is_err() { return false; }
    let Ok(bytes) = serde_json::to_vec_pretty(memory) else { return false };
    let tmp = path.with_extension("json.tmp");
    if std::fs::write(&tmp, bytes).is_err() { return false; }
    if path.is_file() { let _ = std::fs::copy(path, path.with_extension("json.prev")); }
    std::fs::rename(&tmp, path).is_ok()
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn an_emptied_record_never_replaces_a_full_one() {
        let mut full = Memory { device_id: Some("pc".into()), backup_point: Some("Core-RP-1-before-sync".into()), ..Memory::default() };
        full.games.insert("custom:emu-1".into(), Game { title: "Super Metroid".into(), ..Game::default() });
        assert!(!may_replace(&full, &Memory::default()));
        let mut lost_point = full.clone();
        lost_point.backup_point = None;
        assert!(!may_replace(&full, &lost_point));
        let mut more = full.clone();
        more.games.insert("custom:emu-2".into(), Game::default());
        assert!(may_replace(&full, &more));
        assert!(may_replace(&Memory::default(), &full));
    }

    #[test]
    fn sent_saves_keep_the_newest_and_the_session() {
        let mut game = Game { started_at: 1_000, ..Game::default() };
        game.note_sent("aa", 1_000 + 6_300);
        assert_eq!(game.sent_save("aa").map(|sent| sent.played), Some(6_300));
        for n in 0..SENT_KEPT + 5 { game.note_sent(&format!("h{n}"), 9_000 + n as i64); }
        assert_eq!(game.sent.len(), SENT_KEPT);
        assert!(game.sent_save("aa").is_none() && game.sent_save("h0").is_none());
        // A session longer than a day isn't believed (Core was left open).
        let mut long = Game { started_at: 10, ..Game::default() };
        long.note_sent("bb", 10 + 30 * 3600);
        assert_eq!(long.sent_save("bb").map(|sent| sent.played), Some(0));
    }

    #[test]
    fn a_new_server_starts_fresh_and_the_old_ids_are_kept() {
        let mut old = Memory { version: 1, device_id: Some("pc-1".into()), backup_point: Some("Core-RP-1-before-sync".into()),
            server: Some(normalise_server("http://Romm.local:8080/")), ..Memory::default() };
        old.games.insert("custom:emu-1".into(), Game { title: "Super Metroid".into(), rom_id: Some(42), preset: "retroarch".into(),
            file: Some("C:/saves/sm.srm".into()), baseline: Some("abc".into()), pending: Some("two-saves".into()), chosen: true,
            sent: vec![SentSave { hash: "abc".into(), at: 1, played: 2 }], unconfirmed: true, ..Game::default() });
        assert_eq!(old.server.as_deref(), Some("http://romm.local:8080"));
        assert!(!other_server(&old, "http://romm.local:8080"), "the same server, written another way");
        assert!(!other_server(&old, ""), "no address: nothing changes");
        assert!(other_server(&old, "http://192.168.1.20:8080"));
        assert!(!other_server(&Memory::default(), "http://anything"), "a record from before 3.5.0 adopts the address");
        let fresh = fresh_for(&old, "http://192.168.1.20:8080");
        assert_eq!(fresh.device_id, None);
        assert_eq!(fresh.backup_point, old.backup_point, "the restore point stays");
        let game = &fresh.games["custom:emu-1"];
        assert_eq!((game.title.as_str(), game.preset.as_str(), game.file.as_deref()), ("Super Metroid", "retroarch", Some("C:/saves/sm.srm")));
        assert_eq!((game.rom_id, game.baseline.as_deref(), game.pending.as_deref(), game.chosen, game.sent.len(), game.unconfirmed),
            (None, None, None, false, 0, false));
        // The backup holds the old record whole.
        let dir = std::env::temp_dir().join(format!("core-saves-server-{}", std::process::id()));
        let backup = dir.join("sync.server-1.json");
        assert!(write_backup(&backup, &old));
        assert_eq!(read(&backup), Some(old.clone()));
        let _ = std::fs::remove_dir_all(&dir);
    }

    #[test]
    fn the_record_reads_back_what_it_wrote() {
        let dir = std::env::temp_dir().join(format!("core-saves-memory-{}", std::process::id()));
        let path = dir.join("sync.json");
        let mut memory = Memory { version: 1, device_id: Some("d".into()), ..Memory::default() };
        memory.games.insert("g".into(), Game { baseline: Some("abc".into()), chosen: true, ..Game::default() });
        assert!(write(&path, &memory));
        assert_eq!(read(&path), Some(memory.clone()));
        memory.games.get_mut("g").unwrap().chosen = false;
        assert!(write(&path, &memory));
        // The copy before the last write is kept.
        assert!(read(&path.with_extension("json.prev")).is_some_and(|previous| previous.games["g"].chosen));
        let _ = std::fs::remove_dir_all(&dir);
    }
}
