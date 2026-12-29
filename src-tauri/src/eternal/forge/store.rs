//! Forge's records: every mod, the files it places, their size, hash and link type, and each game's profiles
//! (spec, "Records"). Forge never guesses what's in a game folder; it reads these.
//!
//! The same rules as Core's settings since 2.0.0 (the 1.4.0 reset): nothing is written before the records have
//! been read; a write goes to a temporary file that is renamed into place, the copy it replaces is kept as
//! forge.db.prev; a records file that can't be read is set aside, never overwritten; and a write that would empty
//! records that had mods in them is refused unless the change itself was removing them.

use super::places;
use serde::{Deserialize, Serialize};
use std::collections::BTreeMap;
use std::sync::Mutex;

pub const VANILLA: &str = "Vanilla";
pub const MODDED: &str = "Modded";
pub const OFFLINE: &str = "Offline modded";

#[derive(Serialize, Deserialize, Clone, Debug, Default)]
#[serde(default, rename_all = "camelCase")]
pub struct Db {
    pub version: u32,
    pub games: BTreeMap<String, GameRec>,
    /// Forge Legacy's list was read (once, after the on-screen yes) or declined.
    pub legacy_done: bool,
    /// What Nexus said about the account the last time the key was checked (never the key).
    pub nexus_premium: Option<bool>,
    pub nexus_name: Option<String>,
    pub updates_checked_at: i64,
    /// The nxm handler Core registered, so it's only ever Core's own entry that Core changes.
    pub nxm_registered: bool,
}

#[derive(Serialize, Deserialize, Clone, Debug, Default)]
#[serde(default, rename_all = "camelCase")]
pub struct GameRec {
    pub id: String,
    pub name: String,
    /// The game's folder (PC games) or the folder of its ROM.
    pub dir: String,
    pub appid: Option<u32>,
    /// The game's Nexus Mods domain, once known.
    pub domain: Option<String>,
    /// Steam's build id when the mods were last placed: a new one means the game updated.
    pub build: Option<String>,
    /// "pc" or "rom".
    pub kind: String,
    pub rom: Option<String>,
    pub platform: Option<String>,
    /// Clash order: a mod lower in the list wins.
    pub mods: Vec<ModRec>,
    pub profiles: Vec<Profile>,
    pub active: String,
    /// What's in the game folder now because Forge put it there, by lower-case game-relative path.
    pub placed: BTreeMap<String, Placed>,
    /// Game files a mod replaced, kept in `_originals` in staging (game-relative paths as placed).
    pub originals: Vec<String>,
    /// X on a clash: this mod wins this file (lower-case path to mod id).
    pub winners: BTreeMap<String, String>,
    /// Bethesda games: the plugin list as Forge keeps it, in load order.
    pub plugins: Vec<Plugin>,
    pub last_good: Option<LastGood>,
    /// The game updated (or a mod did) since the mods last worked.
    pub changed_since_good: bool,
    /// Changes waiting for the game to close.
    pub waiting: bool,
    /// ROMs: "patched" or "original" when a patched copy exists.
    pub rom_choice: Option<String>,
    pub rom_patched: Option<String>,
    pub session_started: Option<i64>,
}

#[derive(Serialize, Deserialize, Clone, Debug, Default)]
#[serde(default, rename_all = "camelCase")]
pub struct ModRec {
    pub id: String,
    pub name: String,
    pub version: String,
    pub author: String,
    pub category: String,
    /// nexus | thunderstore | gamebanana | github | phone | legacy | framework
    pub source: String,
    pub source_ref: SourceRef,
    /// "files" (data a game reads) or "code" (a DLL, ASI, proxy, script loader or program).
    pub kind: String,
    /// "files" | "rom-patch" | "riivolution" | "eden"
    pub place: String,
    /// The mod's folder in staging (its name only).
    pub staged: String,
    pub size: u64,
    pub files: Vec<ModFile>,
    pub fomod: Option<serde_json::Value>,
    /// A newer version found by the last check.
    pub update: Option<String>,
    /// The version before an update, kept in staging until a clean session.
    pub previous: Option<Previous>,
    pub added_at: i64,
    /// Placed by Forge Legacy, still in the game folder as real files until Forge moves them into staging.
    pub legacy: bool,
    /// ROM patches: the format and the checksum the patch wants.
    pub patch: Option<RomPatch>,
    pub warning: Option<String>,
    /// Core 3.4.0 (code check note N1267): removed while the game ran; the record and its staged files go once the
    /// game has closed and the change is placed.
    pub removing: bool,
}

#[derive(Serialize, Deserialize, Clone, Debug, Default)]
#[serde(default, rename_all = "camelCase")]
pub struct SourceRef {
    pub mod_id: Option<u64>,
    pub file_id: Option<u64>,
    pub domain: Option<String>,
    /// Thunderstore "Owner-Name", GitHub "owner/repo", GameBanana mod id as text.
    pub package: Option<String>,
    pub page: Option<String>,
}

#[derive(Serialize, Deserialize, Clone, Debug, Default)]
#[serde(default, rename_all = "camelCase")]
pub struct ModFile {
    /// Game-relative target, as the game should see it.
    pub rel: String,
    pub size: u64,
    pub hash: Option<String>,
}

#[derive(Serialize, Deserialize, Clone, Debug, Default)]
#[serde(default, rename_all = "camelCase")]
pub struct Previous { pub version: String, pub staged: String, pub files: Vec<ModFile> }

#[derive(Serialize, Deserialize, Clone, Debug, Default)]
#[serde(default, rename_all = "camelCase")]
pub struct RomPatch { pub format: String, pub crc32: Option<String>, pub matches: Option<bool> }

#[derive(Serialize, Deserialize, Clone, Debug, Default)]
#[serde(default, rename_all = "camelCase")]
pub struct Profile {
    pub name: String,
    pub enabled: Vec<String>,
    /// The game's own official offline mode (Halo MCC's launch without anti-cheat), never a bypass.
    pub offline: bool,
}

#[derive(Serialize, Deserialize, Clone, Debug, Default)]
#[serde(default, rename_all = "camelCase")]
pub struct Placed {
    pub mod_id: String,
    /// link | copy | legacy
    pub how: String,
    pub size: u64,
    pub modified: i64,
    /// Core 3.4.0 (code check 14): the mod's staged folder this file came from. An update changes the folder but keeps
    /// the mod id, so both must match before a placed file counts as current. Empty (records from before 3.4.0) never
    /// matches, so files an earlier update left behind are put right on the next placement.
    pub staged: String,
}

#[derive(Serialize, Deserialize, Clone, Debug, Default)]
#[serde(default, rename_all = "camelCase")]
pub struct Plugin { pub name: String, pub on: bool }

#[derive(Serialize, Deserialize, Clone, Debug, Default)]
#[serde(default, rename_all = "camelCase")]
pub struct LastGood {
    pub at: i64,
    pub profile: String,
    pub enabled: Vec<String>,
    pub versions: BTreeMap<String, String>,
}

impl GameRec {
    pub fn profile(&self) -> Option<&Profile> { self.profiles.iter().find(|profile| profile.name == self.active) }
    pub fn enabled(&self) -> Vec<String> { self.profile().map(|profile| profile.enabled.clone()).unwrap_or_default() }
    pub fn is_on(&self, mod_id: &str) -> bool { self.profile().is_some_and(|profile| profile.enabled.iter().any(|id| id == mod_id)) }
    pub fn find(&self, mod_id: &str) -> Option<&ModRec> { self.mods.iter().find(|entry| entry.id == mod_id) }
    pub fn staging(&self) -> std::path::PathBuf { places::staging_root(std::path::Path::new(&self.dir), &self.name) }

    /// Every game starts with Modded and Vanilla; anti-cheat games start on Vanilla.
    pub fn ensure_profiles(&mut self, anti_cheat: bool) {
        if !self.profiles.iter().any(|profile| profile.name == MODDED) {
            self.profiles.insert(0, Profile { name: MODDED.into(), ..Default::default() });
        }
        if !self.profiles.iter().any(|profile| profile.name == VANILLA) {
            self.profiles.push(Profile { name: VANILLA.into(), ..Default::default() });
        }
        if self.active.is_empty() || !self.profiles.iter().any(|profile| profile.name == self.active) {
            self.active = if anti_cheat { VANILLA.into() } else { MODDED.into() };
        }
    }
}

fn mod_count(db: &Db) -> usize { db.games.values().map(|game| game.mods.len()).sum() }

enum Loaded { Fresh, Read(Db) }

struct Holder { db: Option<Db>, broken: bool, allow_shrink: bool }
static HOLDER: Mutex<Holder> = Mutex::new(Holder { db: None, broken: false, allow_shrink: false });

fn read_file() -> Result<Loaded, String> {
    let path = places::records();
    match std::fs::read(&path) {
        Ok(bytes) => match serde_json::from_slice::<Db>(&bytes) {
            Ok(db) => Ok(Loaded::Read(db)),
            Err(error) => {
                // Set aside exactly as it is; the previous copy takes its place if it reads.
                let aside = path.with_extension(format!("unreadable-{}.db", places::now()));
                let _ = std::fs::copy(&path, &aside);
                crate::log::warn(&format!("[core] forge: records didn't read ({error}); kept aside as {}", aside.display()));
                let previous = path.with_extension("db.prev");
                match std::fs::read(&previous).ok().and_then(|bytes| serde_json::from_slice::<Db>(&bytes).ok()) {
                    Some(db) => { crate::log::warn("[core] forge: using the previous copy of the records"); Ok(Loaded::Read(db)) }
                    None => Err("Forge's records couldn't be read, so Forge won't change anything until they can".into()),
                }
            }
        },
        Err(error) if error.kind() == std::io::ErrorKind::NotFound => Ok(Loaded::Fresh),
        Err(error) => Err(format!("Forge's records couldn't be opened: {error}")),
    }
}

fn write_file(db: &Db, allow_shrink: bool) -> Result<(), String> {
    let path = places::records();
    std::fs::create_dir_all(places::root()).map_err(|error| error.to_string())?;
    if !allow_shrink && mod_count(db) == 0 {
        if let Some(on_disk) = std::fs::read(&path).ok().and_then(|bytes| serde_json::from_slice::<Db>(&bytes).ok()) {
            if mod_count(&on_disk) >= 3 {
                crate::log::warn("[core] forge: refused a write that would have emptied the records");
                return Err("Forge refused to empty its records".into());
            }
        }
    }
    let bytes = serde_json::to_vec_pretty(db).map_err(|error| error.to_string())?;
    let temporary = path.with_extension("db.tmp");
    std::fs::write(&temporary, &bytes).map_err(|error| error.to_string())?;
    if path.exists() { let _ = std::fs::copy(&path, path.with_extension("db.prev")); }
    std::fs::rename(&temporary, &path).map_err(|error| error.to_string())
}

fn holder() -> std::sync::MutexGuard<'static, Holder> { HOLDER.lock().unwrap_or_else(|error| error.into_inner()) }

fn ensure_loaded(holder: &mut Holder) -> Result<(), String> {
    if holder.db.is_some() { return Ok(()); }
    if holder.broken { return Err("Forge's records couldn't be read, so Forge won't change anything until they can".into()); }
    match read_file() {
        Ok(Loaded::Read(db)) => { holder.db = Some(db); Ok(()) }
        Ok(Loaded::Fresh) => { holder.db = Some(Db { version: 1, ..Default::default() }); Ok(()) }
        Err(error) => { holder.broken = true; Err(error) }
    }
}

/// Reads the records (loading them first if needed) without changing them.
pub fn read<T>(f: impl FnOnce(&Db) -> T) -> Result<T, String> {
    let mut guard = holder();
    ensure_loaded(&mut guard)?;
    Ok(f(guard.db.as_ref().expect("loaded")))
}

/// Changes the records and writes them. If the write fails, the change is taken back in memory too.
pub fn change<T>(f: impl FnOnce(&mut Db) -> Result<T, String>) -> Result<T, String> {
    let mut guard = holder();
    ensure_loaded(&mut guard)?;
    let before = guard.db.clone().expect("loaded");
    let mut db = before.clone();
    let result = f(&mut db)?;
    let allow = std::mem::take(&mut guard.allow_shrink);
    match write_file(&db, allow) {
        Ok(()) => { guard.db = Some(db); Ok(result) }
        Err(error) => { guard.db = Some(before); Err(error) }
    }
}

/// The next write may leave fewer mods than before (the change is a removal the player asked for).
pub fn allow_shrink() { holder().allow_shrink = true; }

/// A copy of the records for Core's settings backup (restore points), beside the settings.
pub fn copy_into(dir: &std::path::Path) {
    let path = places::records();
    if path.is_file() { let _ = std::fs::copy(&path, dir.join("forge.db")); }
}
