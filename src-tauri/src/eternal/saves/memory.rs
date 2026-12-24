//! What Core remembers about save syncing, in its own file (%LOCALAPPDATA%\Core\Saves\sync.json): RomM's id for this
//! PC (the device), the restore point made before the first sync, and per game the save both sides last agreed on, his
//! choice, and a question waiting for him. No token, no save contents. Written the settings-safe way
//! (settings_guard.rs's rules): loaded before any write, written through a temporary file and a rename, the previous copy
//! kept as sync.json.prev, and never an emptied list over a full one.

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
