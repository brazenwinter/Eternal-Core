//! Core Control's profile files: %LOCALAPPDATA%\Core\Control\profiles\<id>.json, one file per profile, and
//! choices.json beside them (which profile each game uses for each kind of controller).
//!
//! The same rules as Core's settings since 2.0.0 (the settings-reset fix): nothing is written before the folder
//! has been read; every write goes to a temporary file that is then renamed over the old one; the old one is kept
//! as `<id>.json.prev`; and a write that would empty a profile or the choices is refused.

use super::model::{game_key, valid_id, Profile};
use serde::{Deserialize, Serialize};
use std::collections::BTreeMap;
use std::path::PathBuf;
use std::sync::{LazyLock, Mutex};

#[derive(Serialize, Deserialize, Default, Clone, Debug)]
#[serde(rename_all = "camelCase", default)]
pub struct Choices {
    /// Game id ("*" for outside any game) → kind → profile id.
    pub games: BTreeMap<String, BTreeMap<String, String>>,
}

struct Store {
    loaded: bool,
    profiles: BTreeMap<String, Profile>,
    choices: Choices,
}

static STORE: LazyLock<Mutex<Store>> = LazyLock::new(|| Mutex::new(Store { loaded: false, profiles: BTreeMap::new(), choices: Choices::default() }));

pub fn root() -> Option<PathBuf> { std::env::var_os("LOCALAPPDATA").map(|root| PathBuf::from(root).join("Core").join("Control")) }
fn folder() -> Option<PathBuf> { root().map(|dir| dir.join("profiles")) }

fn load(store: &mut Store) {
    if store.loaded { return; }
    if let Some(dir) = folder() {
        if let Ok(entries) = std::fs::read_dir(&dir) {
            for entry in entries.flatten() {
                let path = entry.path();
                if path.extension().and_then(|ext| ext.to_str()) != Some("json") { continue; }
                // A damaged file falls back to its previous copy; neither is ever deleted.
                let read = |path: &PathBuf| std::fs::read_to_string(path).ok().and_then(|text| serde_json::from_str::<Profile>(&text).ok());
                let profile = read(&path).or_else(|| read(&path.with_extension("json.prev")));
                if let Some(mut profile) = profile {
                    let stem = path.file_stem().and_then(|stem| stem.to_str()).unwrap_or_default().to_owned();
                    if profile.id != stem || !valid_id(&profile.id) { continue; }
                    profile.sanitize();
                    store.profiles.insert(profile.id.clone(), profile);
                }
            }
        }
        // Core 3.4.0 (N1169): each copy is parsed on its own, so a damaged choices.json falls back to its previous copy
        // (before, only a file that couldn't be read did, and every game's choice was lost).
        let parse = |name: &str| std::fs::read_to_string(dir.join(name)).ok().and_then(|text| serde_json::from_str::<Choices>(&text).ok());
        store.choices = parse("choices.json").or_else(|| parse("choices.json.prev")).unwrap_or_default();
    }
    store.loaded = true;
}

fn write(name: &str, text: &str) -> Result<(), String> {
    let dir = folder().ok_or("No place for Core Control's profiles")?;
    std::fs::create_dir_all(&dir).map_err(|error| error.to_string())?;
    let path = dir.join(name);
    let temporary = dir.join(format!("{name}.tmp"));
    std::fs::write(&temporary, text).map_err(|error| error.to_string())?;
    // Core 3.4.0 (N1169): a damaged file never replaces the good previous copy.
    let parses = std::fs::read_to_string(&path).ok().is_some_and(|old| serde_json::from_str::<serde_json::Value>(&old).is_ok());
    if path.is_file() && parses { let _ = std::fs::copy(&path, dir.join(format!("{name}.prev"))); }
    std::fs::rename(&temporary, &path).map_err(|error| error.to_string())
}

fn with<T>(f: impl FnOnce(&mut Store) -> T) -> T {
    let mut store = STORE.lock().unwrap_or_else(|error| error.into_inner());
    load(&mut store);
    f(&mut store)
}

/// Every saved profile for a kind of controller (all kinds with `None`).
pub fn list(kind: Option<&str>) -> Vec<Profile> {
    with(|store| store.profiles.values().filter(|profile| kind.is_none_or(|kind| profile.kind == kind)).cloned().collect())
}

pub fn get(id: &str) -> Option<Profile> { with(|store| store.profiles.get(id).cloned()) }

/// Saves a profile (after loading what's on disk). Refuses a profile without an id or name.
pub fn save(mut profile: Profile) -> Result<Profile, String> {
    if !valid_id(&profile.id) { return Err("That profile has no proper name on disk".into()); }
    profile.sanitize();
    let text = serde_json::to_string_pretty(&profile).map_err(|error| error.to_string())?;
    if text.len() < 40 { return Err("Core refused to save an empty profile".into()); }
    with(|store| {
        write(&format!("{}.json", profile.id), &text)?;
        store.profiles.insert(profile.id.clone(), profile.clone());
        Ok(profile)
    })
}

/// A new custom profile for a kind, copied from `base` (or the kind's default).
pub fn create(kind: &str, name: &str, base: Option<&Profile>) -> Result<Profile, String> {
    let id = with(|store| (1..1000).map(|n| format!("custom.{kind}.{n}")).find(|id| !store.profiles.contains_key(id)))
        .ok_or("Too many profiles for this controller")?;
    let mut profile = base.cloned().unwrap_or_else(|| Profile::default_for(kind));
    profile.id = id;
    profile.name = name.into();
    profile.kind = kind.into();
    profile.game = None;
    profile.game_name = None;
    save(profile)
}

pub fn game_profile_id(game: &str, kind: &str) -> String { format!("game.{}.{kind}", game_key(game)) }

/// The profile a game uses for a kind of controller: the one chosen for it, else its own game profile, else
/// the kind's default (saved or built in). Outside games (`None`), the default.
pub fn resolve(game: Option<&str>, kind: &str) -> Profile {
    with(|store| {
        let chosen = game.and_then(|game| store.choices.games.get(game)).and_then(|kinds| kinds.get(kind))
            .and_then(|id| store.profiles.get(id));
        let own = game.and_then(|game| store.profiles.get(&game_profile_id(game, kind)));
        let default = store.profiles.get(&format!("default.{kind}"));
        chosen.or(own).or(default).cloned().unwrap_or_else(|| Profile::default_for(kind))
    })
}

/// Chooses which profile a game uses for a kind (`None` → back to automatic).
pub fn choose(game: &str, kind: &str, profile: Option<&str>) -> Result<(), String> {
    with(|store| {
        let mut next = store.choices.clone();
        match profile {
            Some(id) if valid_id(id) => { next.games.entry(game.to_owned()).or_default().insert(kind.to_owned(), id.to_owned()); }
            Some(_) => return Err("Unknown profile".into()),
            None => { if let Some(kinds) = next.games.get_mut(game) { kinds.remove(kind); } next.games.retain(|_, kinds| !kinds.is_empty()); }
        }
        // Never write an emptied list over a full one by accident: only one entry may go at a time.
        let before: usize = store.choices.games.values().map(BTreeMap::len).sum();
        let after: usize = next.games.values().map(BTreeMap::len).sum();
        if after + 1 < before { return Err("Core refused to empty the profile choices".into()); }
        write("choices.json", &serde_json::to_string_pretty(&next).map_err(|error| error.to_string())?)?;
        store.choices = next;
        Ok(())
    })
}
