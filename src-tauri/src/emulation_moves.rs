//! Andrea, 27 Dec: «Se sposto dei giochi emulati in un'altra cartella vengono visualizzati così invece di
//! aggiornarsi. I giochi emulati non sono dei download e non devono crearsi doppioni».
//!
//! A ROM that changes folder is the same game. Before a scan looks anything up for a file it does not know,
//! that file is compared with the games whose own file is gone: when it is one of those, the game keeps its
//! id, its hours, its choices and its pictures, and only learns the new path. Nothing is looked up or
//! downloaded a second time. The duplicates earlier versions made are joined back in the same way.
//!
//! A game whose file is gone from a folder that is still there leaves the library, but what the player had
//! with it is kept for a while: the file can come back, or turn up in another folder.

use std::collections::{BTreeMap, HashMap, HashSet};
use std::path::Path;
use std::sync::Mutex;

use serde_json::{Map, Value};
use tauri::{AppHandle, Emitter, Manager};

use super::{emulation_path_key, emulation_refresh_bindings, extension, game_emulation_platform, listed_format, preferred_refresh_binding, saved_profiles, Profile};
use crate::model::now;
use crate::store::{AppState, Cache, CustomGame, GameMeta, GoneRom, Settings, UserData};

/// How long a game whose file is gone waits for it before its pictures are deleted.
const KEPT_FOR: i64 = 60 * 24 * 3600;
/// Fields of `emulation` keyed by the file's path: what the player chose, and what a scan found by itself.
const CHOSEN: [&str; 3] = ["titles", "associations", "assignments"];
const FOUND: [&str; 3] = ["verifiedTitles", "reviewCatalog", "reviewArtwork"];

/// A game file present on disk, and the consoles it can belong to.
pub(super) struct FoundRom {
    pub(super) path: String,
    pub(super) platforms: Vec<&'static str>,
}

struct Lost {
    key: String,
    platform: &'static str,
    name: String,
}

#[derive(Clone, Default)]
struct Moves {
    /// Path keys, old and new.
    paths: Vec<(String, String)>,
    /// Library ids of the duplicates, and the game each one was joined to.
    ids: HashMap<String, String>,
}

/// What was moved while Aster runs: a settings form opened before the move still holds the old paths, and
/// its save must not bring them back.
static MOVED: Mutex<Vec<Moves>> = Mutex::new(Vec::new());

/// File and folder names that many games share, and so say nothing about which game it is.
fn shared_name(stem: &str) -> bool {
    let base = stem.trim_end_matches(|c: char| c.is_ascii_digit() || matches!(c, ' ' | '_' | '-' | '.' | '(' | ')'));
    if base.is_empty() { return stem.chars().filter(char::is_ascii_digit).count() <= 2; }
    matches!(base, "eboot" | "boot" | "default" | "main" | "usrdir" | "ps3_game" | "disc" | "disk" | "cd" | "dvd" | "track"
        | "game" | "rom" | "roms" | "image" | "data" | "code" | "content" | "app" | "index" | "iso" | "backup" | "read")
}

/// The part of a path that names the game: the file, or the file with the folders above it up to the first
/// one with a name of its own (BLUS30001\PS3_GAME\USRDIR\EBOOT.BIN).
fn identity(path: &str) -> Option<String> {
    let key = emulation_path_key(path);
    let mut parts = key.rsplit('\\').filter(|part| !part.is_empty());
    let mut name = parts.next()?.to_owned();
    let mut shared = shared_name(name.rsplit_once('.').map_or(name.as_str(), |(stem, _)| stem));
    while shared {
        let folder = parts.next().filter(|folder| !folder.ends_with(':'))?;
        shared = shared_name(folder);
        name = format!("{folder}\\{name}");
    }
    Some(name)
}

fn folder_name(key: &str) -> &str {
    key.rsplit('\\').nth(1).unwrap_or_default()
}

/// Not there any more, as opposed to a file that cannot be read now.
pub(super) fn gone(path: &Path) -> bool {
    matches!(std::fs::metadata(path), Err(error) if error.kind() == std::io::ErrorKind::NotFound)
}

fn volume_there(path: &str) -> bool {
    Path::new(path).ancestors().last().is_some_and(Path::is_dir)
}

/// Whether `twin` is the card a move left behind: added after the lost game, which was not played since. Two games
/// of the player's own that share a file name stay two.
fn came_later(user: &UserData, lost: &str, twin: &str) -> bool {
    let meta = |id: &str| user.meta.get(&format!("custom:{id}"));
    let Some(added) = meta(twin).and_then(|meta| meta.added_at) else { return false };
    meta(lost).and_then(|meta| meta.added_at).is_none_or(|at| at + 60 < added)
        && meta(lost).and_then(|meta| meta.last_played).is_none_or(|at| at < added)
}

/// Whether two files are one game copied. A big one is compared at 64 places along it, not read whole: a start
/// must not wait for a DVD.
fn same_bytes(one: &Path, other: &Path) -> std::io::Result<bool> {
    use std::io::{Read, Seek, SeekFrom};
    const BLOCK: u64 = 1024 * 1024;
    const PLACES: u64 = 64;
    let (mut one, mut other) = (std::fs::File::open(one)?, std::fs::File::open(other)?);
    let size = one.metadata()?.len();
    if size == 0 || size != other.metadata()?.len() { return Ok(false); }
    let (mut left, mut right) = (vec![0u8; BLOCK as usize], vec![0u8; BLOCK as usize]);
    let places = size.div_ceil(BLOCK).min(PLACES);
    for place in 0..places {
        let at = if places < PLACES { place * BLOCK } else { (size - BLOCK) / (PLACES - 1) * place };
        let length = BLOCK.min(size - at) as usize;
        one.seek(SeekFrom::Start(at))?;
        other.seek(SeekFrom::Start(at))?;
        one.read_exact(&mut left[..length])?;
        other.read_exact(&mut right[..length])?;
        if left[..length] != right[..length] { return Ok(false); }
    }
    Ok(true)
}

/// A game both moved and copied: the new files that are the same one, each with the first of them. Files that only
/// list others say nothing about the game.
fn same_files(found: &[FoundRom], names: &HashSet<String>, known: &HashSet<String>) -> HashMap<usize, usize> {
    let mut by_name = HashMap::<String, Vec<usize>>::new();
    for (index, rom) in found.iter().enumerate() {
        let format = extension(Path::new(&rom.path)).to_ascii_lowercase();
        if matches!(format.as_str(), "cue" | "m3u" | "gdi" | "ccd") || known.contains(&emulation_path_key(&rom.path)) { continue; }
        if let Some(name) = identity(&rom.path).filter(|name| names.contains(name)) { by_name.entry(name).or_default().push(index); }
    }
    let mut copies = HashMap::new();
    for indexes in by_name.into_values().filter(|indexes| indexes.len() > 1) {
        let mut first = Vec::<usize>::new();
        for index in indexes {
            let same = first.iter().copied()
                .find(|&other| same_bytes(Path::new(&found[other].path), Path::new(&found[index].path)).unwrap_or(false));
            match same {
                Some(other) => { copies.insert(other, other); copies.insert(index, other); }
                None => first.push(index),
            }
        }
    }
    copies
}

/// Which found file each missing one is. Only a match that cannot be another game counts.
fn pair(lost: &[Lost], found: &[FoundRom], known: &HashSet<String>, copies: &HashMap<usize, usize>) -> Vec<(usize, usize)> {
    let keys: Vec<String> = found.iter().map(|rom| emulation_path_key(&rom.path)).collect();
    let mut by_name = HashMap::<String, Vec<usize>>::new();
    for (index, rom) in found.iter().enumerate() {
        if let Some(name) = identity(&rom.path) { by_name.entry(name).or_default().push(index); }
    }
    let mut groups = BTreeMap::<(&str, &str), Vec<usize>>::new();
    for (index, rom) in lost.iter().enumerate() { groups.entry((rom.platform, &rom.name)).or_default().push(index); }
    let mut pairs = Vec::new();
    let mut taken = HashSet::new();
    for ((platform, name), mut missing) in groups {
        let mut options: Vec<usize> = by_name.get(name).into_iter().flatten().copied()
            .filter(|index| found[*index].platforms.contains(&platform) && !taken.contains(index)).collect();
        let first = pairs.len();
        // The file is back where it was.
        missing.retain(|&rom| match options.iter().position(|&option| keys[option] == lost[rom].key) {
            Some(at) => { pairs.push((rom, options.remove(at))); false }
            None => true,
        });
        if missing.len() == 1 {
            let mut taken = HashSet::new();
            options.retain(|option| copies.get(option).is_none_or(|first| taken.insert(*first)));
        }
        let fresh: Vec<usize> = options.iter().copied().filter(|&option| !known.contains(&keys[option])).collect();
        if let [rom] = missing[..] {
            match (&fresh[..], &options[..]) {
                ([only], _) | ([], [only]) => pairs.push((rom, *only)),
                _ => {}
            }
        }
        if pairs.iter().skip(first).all(|(rom, _)| !missing.contains(rom)) {
            // Several files with one name: the folder they were in tells them apart.
            for &rom in &missing {
                let folder = folder_name(&lost[rom].key);
                let same: Vec<usize> = options.iter().copied().filter(|&option| folder_name(&keys[option]) == folder).collect();
                if missing.iter().filter(|&&other| folder_name(&lost[other].key) == folder).count() == 1 {
                    if let [only] = same[..] { pairs.push((rom, only)); }
                }
            }
        }
        taken.extend(pairs.iter().skip(first).map(|&(_, option)| option));
    }
    pairs
}

fn rename_ids(value: &mut Value, ids: &HashMap<String, String>) {
    match value {
        Value::String(text) => if let Some(id) = ids.get(text.as_str()) { *text = id.clone(); },
        Value::Array(items) => {
            let touched = items.iter().any(|item| item.as_str().is_some_and(|text| ids.contains_key(text)));
            for item in items.iter_mut() { rename_ids(item, ids); }
            if touched {
                let mut seen = HashSet::new();
                items.retain(|item| item.as_str().is_none_or(|text| seen.insert(text.to_owned())));
            }
        }
        Value::Object(fields) => {
            let renamed: Vec<String> = fields.keys().filter(|key| ids.contains_key(key.as_str())).cloned().collect();
            for key in renamed {
                if let Some(kept) = fields.remove(&key) { fields.entry(ids[&key].clone()).or_insert(kept); }
            }
            for item in fields.values_mut() { rename_ids(item, ids); }
        }
        _ => {}
    }
}

fn move_paths(emulation: &mut Map<String, Value>, paths: &[(String, String)]) {
    for (fields, chosen) in [(CHOSEN, true), (FOUND, false)] {
        for field in fields {
            let Some(entries) = emulation.get_mut(field).and_then(Value::as_object_mut) else { continue };
            for (old, new) in paths {
                let Some(value) = entries.remove(old) else { continue };
                if chosen { entries.insert(new.clone(), value); } else { entries.entry(new.clone()).or_insert(value); }
            }
        }
    }
}

fn apply(settings: &mut Settings, moves: &Moves) {
    let Some(aster) = settings.aster.as_mut() else { return };
    if let Some(emulation) = aster.get_mut("emulation").and_then(Value::as_object_mut) { move_paths(emulation, &moves.paths); }
    if !moves.ids.is_empty() { rename_ids(aster, &moves.ids); }
}

/// The paths a settings save still names from before a move, brought up to date.
pub(crate) fn keep_moves(settings: &mut Settings, user: &UserData) {
    let moved = MOVED.lock().unwrap_or_else(|error| error.into_inner()).clone();
    if moved.is_empty() { return; }
    // Another game can have taken the old place since.
    let present: HashSet<String> = user.custom.iter().filter_map(|game| game.rom_path.as_deref()).map(emulation_path_key).collect();
    let ids: HashSet<String> = user.custom.iter().map(|game| format!("custom:{}", game.id)).collect();
    for mut moves in moved {
        moves.paths.retain(|(old, _)| !present.contains(old));
        moves.ids.retain(|old, _| !ids.contains(old));
        apply(settings, &moves);
    }
}

fn join_meta(kept: &mut GameMeta, other: GameMeta) {
    kept.favorite |= other.favorite;
    kept.tracked_minutes = kept.tracked_minutes.saturating_add(other.tracked_minutes);
    kept.last_played = kept.last_played.max(other.last_played);
    kept.added_at = match (kept.added_at, other.added_at) { (Some(a), Some(b)) => Some(a.min(b)), (a, b) => a.or(b) };
    kept.installed_at = kept.installed_at.or(other.installed_at);
    for (slot, spare) in [(&mut kept.art.cover, other.art.cover), (&mut kept.art.square_cover, other.art.square_cover),
        (&mut kept.art.hero, other.art.hero), (&mut kept.art.logo, other.art.logo), (&mut kept.art.icon, other.art.icon)] {
        if slot.is_empty() { *slot = spare; }
    }
    if kept.association.is_none() && kept.emulation_catalog.is_none() {
        kept.association = other.association;
        kept.emulation_catalog = other.emulation_catalog;
    }
    kept.display_name = kept.display_name.take().or(other.display_name);
    kept.sort_as = kept.sort_as.take().or(other.sort_as);
    kept.user_tag = kept.user_tag.take().or(other.user_tag);
    kept.emulation_graphics = kept.emulation_graphics.take().or(other.emulation_graphics);
}

fn join_cache(cache: &mut Cache, from: &str, to: &str) {
    if let Some(art) = cache.art.remove(from) {
        if cache.art.get(to).is_none_or(|kept| kept.art.is_empty()) { cache.art.insert(to.to_owned(), art); }
    }
    if let Some(value) = cache.covers.remove(from) { cache.covers.entry(to.to_owned()).or_insert(value); }
    if let Some(value) = cache.local_meta.remove(from) { cache.local_meta.entry(to.to_owned()).or_insert(value); }
    if let Some(value) = cache.linked_cover_sources.remove(from) { cache.linked_cover_sources.entry(to.to_owned()).or_insert(value); }
    if let Some(value) = cache.linked_cover_associations.remove(from) { cache.linked_cover_associations.entry(to.to_owned()).or_insert(value); }
}

fn excluded(settings: &Settings) -> Vec<String> {
    settings.aster.as_ref().and_then(|aster| aster.pointer("/emulation/excluded")).and_then(Value::as_array).into_iter().flatten()
        .filter_map(Value::as_str).map(str::to_owned).collect()
}

/// A game the player left out stays left out when its file changes folder.
fn move_excluded(settings: &mut Settings, missing: &HashSet<String>, free: &[&FoundRom]) -> bool {
    let listed = excluded(settings);
    let already: HashSet<String> = listed.iter().map(|path| emulation_path_key(path)).collect();
    let mut wanted = HashMap::<String, Vec<String>>::new();
    for path in listed.iter().filter(|path| missing.contains(&emulation_path_key(path)) && volume_there(path)) {
        if let Some(name) = identity(path) { wanted.entry(name).or_default().push(emulation_path_key(path)); }
    }
    if wanted.is_empty() { return false; }
    let mut options = HashMap::<String, Vec<String>>::new();
    for rom in free {
        let key = emulation_path_key(&rom.path);
        if already.contains(&key) { continue; }
        if let Some(name) = identity(&rom.path) { options.entry(name).or_default().push(key); }
    }
    let moved: HashMap<String, String> = wanted.into_iter().filter_map(|(name, old)| {
        let new = options.remove(&name)?;
        match (&old[..], &new[..]) { ([old], [new]) => Some((old.clone(), new.clone())), _ => None }
    }).collect();
    let Some(entries) = settings.aster.as_mut().and_then(|aster| aster.pointer_mut("/emulation/excluded")).and_then(Value::as_array_mut)
        .filter(|_| !moved.is_empty()) else { return false };
    for entry in entries {
        if let Some(new) = entry.as_str().and_then(|path| moved.get(&emulation_path_key(path))) { *entry = Value::String(new.clone()); }
    }
    true
}

/// Gives the games whose file moved their new path, and joins the duplicates a move had made. `given` is the
/// emulator the player is importing with. Returns how many games changed.
pub(super) fn reconcile(app: &AppHandle, found: &[FoundRom], given: Option<&Profile>) -> usize {
    let count = reconcile_library(&app.state::<AppState>(), found, given);
    if count > 0 { let _ = app.emit_to("main", "aster:emulated-games-moved", count); }
    count
}

fn reconcile_library(state: &AppState, found: &[FoundRom], given: Option<&Profile>) -> usize {
    if found.is_empty() { return 0; }
    // The disk is asked before the library is held: a sleeping drive must not stop everything else.
    let (paths, parked, settings) = {
        let user = state.user.lock().unwrap();
        let mut paths: Vec<String> = user.custom.iter().filter(|game| game.id.starts_with("emu-")).filter_map(|game| game.rom_path.clone()).collect();
        paths.extend(excluded(&user.settings));
        if paths.is_empty() && user.gone_roms.is_empty() { return 0; }
        let parked: Vec<String> = user.gone_roms.iter().filter_map(|entry| entry.game.rom_path.clone()).collect();
        (paths, parked, user.settings.clone())
    };
    let missing: HashSet<String> = paths.iter().filter(|path| gone(Path::new(path))).map(|path| emulation_path_key(path)).collect();
    let names: HashSet<String> = missing.iter().chain(&parked).filter_map(|path| identity(path)).collect();
    let present: HashSet<String> = paths.iter().map(|path| emulation_path_key(path)).filter(|key| !missing.contains(key)).collect();
    let copies = same_files(found, &names, &present);
    let bindings = emulation_refresh_bindings(&settings);
    let profiles = saved_profiles(&settings);

    let mut cache = state.cache.lock().unwrap();
    let mut user = state.user.lock().unwrap();
    if missing.is_empty() && user.gone_roms.is_empty() { return 0; }
    // Every game without its file: its id, its path key, its path and whether it had already left the library.
    let waiting: Vec<(String, String, String, bool)> = user.custom.iter().filter(|game| game.id.starts_with("emu-")).map(|game| (game, false))
        .chain(user.gone_roms.iter().map(|entry| (&entry.game, true)))
        .filter_map(|(game, parked)| {
            let path = game.rom_path.clone()?;
            let key = emulation_path_key(&path);
            (parked || missing.contains(&key)).then(|| (game.id.clone(), key, path, parked))
        }).collect();
    let mut lost = Vec::<Lost>::new();
    for game in user.custom.iter().chain(user.gone_roms.iter().map(|entry| &entry.game)) {
        let Some(path) = game.rom_path.as_deref() else { continue };
        let key = emulation_path_key(path);
        if !waiting.iter().any(|(id, ..)| *id == game.id) || lost.iter().any(|rom| rom.key == key) { continue; }
        if let (Some(platform), Some(name)) = (game_emulation_platform(game, &user.settings), identity(path)) {
            lost.push(Lost { key, platform, name });
        }
    }
    let known: HashSet<String> = user.custom.iter().filter_map(|game| game.rom_path.as_deref()).map(emulation_path_key)
        .filter(|key| !missing.contains(key)).collect();
    let pairs = pair(&lost, found, &known, &copies);

    let before = (user.settings.clone(), user.custom.clone(), user.gone_roms.clone(), user.retro_games.clone());
    let mut metas = Vec::<(String, Option<GameMeta>)>::new();
    let mut moves = Moves::default();
    let mut settled = Vec::<String>::new();
    for &(rom, option) in &pairs {
        let (lost, target) = (&lost[rom], &found[option]);
        let key = emulation_path_key(&target.path);
        let owners: Vec<_> = waiting.iter().filter(|(_, path, ..)| *path == lost.key).collect();
        for (id, _, path, parked) in &owners {
            let Some(mut game) = (if *parked { user.gone_roms.iter().find(|entry| entry.game.id == *id).map(|entry| entry.game.clone()) }
                else { user.custom.iter().find(|game| game.id == *id).cloned() }) else { continue };
            let twin = user.custom.iter().find(|other| other.id != *id && !settled.contains(&other.id)
                && other.rom_path.as_deref().is_some_and(|path| emulation_path_key(path) == key)
                && (owners.len() == 1 || other.emulator_profile == game.emulator_profile)).cloned();
            // Two copies, one on a drive that is not connected now: both are the player's.
            if twin.is_some() && !parked && !volume_there(path) { continue; }
            if twin.as_ref().is_some_and(|twin| !came_later(&user, id, &twin.id)) { continue; }
            let format = listed_format(&target.path);
            let profile = given.or_else(|| profiles.iter().find(|profile| Some(profile.id.as_str()) == game.emulator_profile.as_deref()
                    && Path::new(&profile.executable).is_file() && (profile.kind == "rpcs3" || profile.reads_format(&format))))
                .or_else(|| preferred_refresh_binding(&bindings, &key, lost.platform).map(|index| &bindings[index].profile));
            let command = profile.and_then(|profile| Some((crate::library::real_path(&profile.executable),
                    profile.game_arguments(Path::new(&target.path)).ok()?, Some(profile.id.clone()))))
                .or_else(|| twin.as_ref().map(|twin| (twin.path.clone(), twin.args.clone(), twin.emulator_profile.clone())));
            let Some((path, args, profile)) = command else { continue };
            game = CustomGame { path, args, rom_path: Some(target.path.clone()), emulator_profile: profile, target: None, ..game };
            if *parked {
                user.gone_roms.retain(|entry| entry.game.id != *id);
                user.custom.push(game);
            } else if let Some(slot) = user.custom.iter_mut().find(|entry| entry.id == *id) { *slot = game; }
            if let Some(twin) = twin {
                let (old, new) = (format!("custom:{}", twin.id), format!("custom:{id}"));
                user.custom.retain(|entry| entry.id != twin.id);
                metas.push((new.clone(), user.meta.get(&new).cloned()));
                if let Some(other) = user.meta.remove(&old) {
                    metas.push((old.clone(), Some(other.clone())));
                    join_meta(user.meta.entry(new.clone()).or_default(), other);
                }
                if let Some(linked) = user.retro_games.remove(&old) { user.retro_games.entry(new.clone()).or_insert(linked); }
                moves.ids.insert(old, new);
            }
            if key != lost.key && !moves.paths.iter().any(|(old, _)| *old == lost.key) { moves.paths.push((lost.key.clone(), key.clone())); }
            settled.push(id.clone());
        }
    }
    apply(&mut user.settings, &moves);
    let used: HashSet<usize> = pairs.iter().map(|&(_, option)| option).collect();
    let free: Vec<&FoundRom> = found.iter().enumerate()
        .filter(|(index, rom)| !used.contains(index) && !known.contains(&emulation_path_key(&rom.path))).map(|(_, rom)| rom).collect();
    let left_out = move_excluded(&mut user.settings, &missing, &free);
    if settled.is_empty() && !left_out { return 0; }
    if let Err(error) = state.save_user_checked(&user) {
        (user.settings, user.custom, user.gone_roms, user.retro_games) = before;
        for (id, meta) in metas.into_iter().rev() {
            if let Some(meta) = meta { user.meta.insert(id, meta); } else { user.meta.remove(&id); }
        }
        crate::log::warn(&format!("emulation: the new places of {} games were not saved: {error}", settled.len()));
        return 0;
    }
    if settled.is_empty() { return 0; }
    for (old, new) in &moves.ids {
        join_cache(&mut cache, old, new);
        if let Some(id) = old.strip_prefix("custom:") { state.removed_custom_media.lock().unwrap().insert(id.to_owned()); }
    }
    let ids: HashSet<String> = settled.iter().map(|id| format!("custom:{id}")).collect();
    cache.library.retain(|game| !ids.contains(&game.id) && !moves.ids.contains_key(&game.id));
    cache.library.extend(user.custom.iter().filter(|game| settled.contains(&game.id)).map(crate::library::custom_game));
    cache.library.sort_by_key(|game| crate::library::sort_key(&game.name));
    state.save_cache(&cache);
    crate::log::info(&format!("emulation: {} games kept their place in the library, their files had moved ({} duplicates joined)",
        settled.len(), moves.ids.len()));
    MOVED.lock().unwrap_or_else(|error| error.into_inner()).push(moves);
    settled.len()
}

/// Takes the games whose file is gone out of the library. Hours, choices and pictures stay for `KEPT_FOR`.
pub(super) fn park(state: &AppState, ids: &[String]) -> Result<usize, String> {
    if ids.is_empty() { return Ok(0); }
    let mut cache = state.cache.lock().unwrap();
    let mut user = state.user.lock().unwrap();
    let before = (user.custom.clone(), user.gone_roms.clone());
    let (leaving, staying): (Vec<_>, Vec<_>) = std::mem::take(&mut user.custom).into_iter().partition(|game| ids.contains(&game.id));
    user.custom = staying;
    user.gone_roms.retain(|entry| !ids.contains(&entry.game.id));
    let at = now();
    user.gone_roms.extend(leaving.iter().map(|game| GoneRom { game: game.clone(), at }));
    if let Err(error) = state.save_user_checked(&user) {
        (user.custom, user.gone_roms) = before;
        return Err(error);
    }
    cache.library.retain(|game| !(game.source == "custom" && ids.contains(&game.source_id)));
    state.save_cache(&cache);
    Ok(leaving.len())
}

/// Files gone for good: their pictures go too. The caller holds the media locks.
pub(super) fn forget_expired(state: &AppState) {
    let mut cache = state.cache.lock().unwrap();
    let mut user = state.user.lock().unwrap();
    let oldest = now() - KEPT_FOR;
    let expired: Vec<CustomGame> = user.gone_roms.iter().filter(|entry| entry.at < oldest).map(|entry| entry.game.clone()).collect();
    if expired.is_empty() { return; }
    let ids: Vec<String> = expired.iter().map(|game| format!("custom:{}", game.id)).collect();
    let present: HashSet<String> = user.custom.iter().filter_map(|game| game.rom_path.as_deref()).map(emulation_path_key).collect();
    let roms = expired.iter().filter_map(|game| game.rom_path.as_deref()).map(emulation_path_key).filter(|rom| !present.contains(rom)).collect();
    let before = (user.settings.clone(), user.gone_roms.clone());
    let metas: Vec<_> = ids.iter().filter_map(|id| Some((id.clone(), user.meta.get(id)?.clone()))).collect();
    user.gone_roms.retain(|entry| entry.at >= oldest);
    let media = crate::replaced_media::remove_library_media(&mut user, &ids, &roms, state.dir());
    if state.save_user_checked(&user).is_err() {
        (user.settings, user.gone_roms) = before;
        user.meta.extend(metas);
        return;
    }
    for id in &ids { super::clear_rom_cache(&mut cache, id); }
    state.save_cache(&cache);
    drop(cache);
    crate::replaced_media::retire_library_media(state, &user, media);
}

#[cfg(test)]
mod tests {
    use super::*;
    use serde_json::json;

    fn lost(path: &str, platform: &'static str) -> Lost {
        Lost { key: emulation_path_key(path), platform, name: identity(path).unwrap() }
    }

    fn found(path: &str, platform: &'static str) -> FoundRom {
        FoundRom { path: path.into(), platforms: vec![platform] }
    }

    #[test]
    fn a_shared_file_name_takes_the_games_folder_with_it() {
        assert_eq!(identity(r"F:\roms\xbox\Halo 2 (USA).iso").as_deref(), Some("halo 2 (usa).iso"));
        assert_eq!(identity(r"F:\roms\ps3\BLUS30001\PS3_GAME\USRDIR\EBOOT.BIN").as_deref(), Some(r"blus30001\ps3_game\usrdir\eboot.bin"));
        assert_eq!(identity(r"F:\roms\arcade\1942.zip").as_deref(), Some("1942.zip"));
        assert_eq!(identity(r"F:\roms\psx\Ico\Disc 1.chd").as_deref(), Some(r"ico\disc 1.chd"));
        assert_eq!(identity(r"F:\game.iso"), None);
    }

    #[test]
    fn a_moved_file_is_the_same_game_and_an_unclear_one_is_not() {
        let known = HashSet::new();
        let none = HashMap::new();
        let one = [lost(r"F:\old\Halo.iso", "xbox")];
        assert_eq!(pair(&one, &[found(r"F:\new\HALO.ISO", "xbox")], &known, &none), [(0, 0)]);
        assert!(pair(&one, &[found(r"F:\new\Halo.iso", "ps2")], &known, &none).is_empty());
        let both = [found(r"F:\a\Halo.iso", "xbox"), found(r"F:\b\Halo.iso", "xbox")];
        assert!(pair(&one, &both, &known, &none).is_empty());
        // Moved and copied: one file twice is still that game.
        assert_eq!(pair(&one, &both, &known, &HashMap::from([(0, 0), (1, 0)])), [(0, 0)]);
        // The duplicate an earlier version made: the file at the new place already has a card.
        let twin = HashSet::from([emulation_path_key(r"F:\new\Halo.iso")]);
        assert_eq!(pair(&one, &[found(r"F:\new\Halo.iso", "xbox")], &twin, &none), [(0, 0)]);
        // Two games with one file name are told apart by their folder.
        let two = [lost(r"F:\old\USA\Halo.iso", "xbox"), lost(r"F:\old\EUR\Halo.iso", "xbox")];
        let mut pairs = pair(&two, &[found(r"G:\x\EUR\Halo.iso", "xbox"), found(r"G:\x\USA\Halo.iso", "xbox")], &known, &none);
        pairs.sort_unstable();
        assert_eq!(pairs, [(0, 1), (1, 0)]);
    }

    #[test]
    fn a_copied_file_is_known_by_what_it_holds() {
        let dir = std::env::temp_dir().join(format!("aster-copies-{}", std::process::id()));
        for (folder, bytes) in [("a", b"same"), ("b", b"same"), ("c", b"else")] {
            std::fs::create_dir_all(dir.join(folder)).unwrap();
            std::fs::write(dir.join(folder).join("Halo.iso"), bytes).unwrap();
        }
        let roms: Vec<FoundRom> = ["a", "b", "c"].map(|folder| found(&dir.join(folder).join("Halo.iso").to_string_lossy(), "xbox")).into();
        let names = HashSet::from(["halo.iso".to_owned()]);
        assert_eq!(same_files(&roms, &names, &HashSet::new()), HashMap::from([(0, 0), (1, 0)]));
        assert!(same_files(&roms, &HashSet::new(), &HashSet::new()).is_empty());
        std::fs::remove_dir_all(dir).unwrap();
    }

    #[test]
    fn a_game_the_player_already_had_is_not_a_duplicate() {
        let mut user = UserData::default();
        let mut meta = |id: &str, added: i64, played: Option<i64>| {
            user.meta.insert(format!("custom:{id}"), GameMeta { added_at: Some(added), last_played: played, ..Default::default() });
        };
        meta("lost", 1000, Some(2000));
        meta("later", 5000, None);
        meta("together", 1010, None);
        meta("played", 1500, None);
        assert!(came_later(&user, "lost", "later"));
        assert!(!came_later(&user, "lost", "together") && !came_later(&user, "lost", "played") && !came_later(&user, "lost", "unknown"));
    }

    #[test]
    fn choices_follow_the_file_and_a_joined_duplicate_leaves_no_trace() {
        let mut settings = Settings::default();
        settings.aster = Some(json!({
            "emulation": {
                "titles": {"f:\\old\\a.iso": "Mine", "f:\\new\\a.iso": "Automatic"},
                "reviewArtwork": {"f:\\old\\a.iso": {"cover": "old"}, "f:\\new\\a.iso": {"cover": "new"}},
                "assignments": {"f:\\old\\b.iso": "xbox"},
            },
            "gameMedia": {"custom:emu-2": {"theme": 1}},
            "collections": [{"games": ["custom:emu-1", "custom:emu-2", "steam:10"]}],
        }));
        let moves = Moves {
            paths: vec![(r"f:\old\a.iso".into(), r"f:\new\a.iso".into()), (r"f:\old\b.iso".into(), r"f:\new\b.iso".into())],
            ids: HashMap::from([("custom:emu-2".to_owned(), "custom:emu-1".to_owned())]),
        };
        for _ in 0..2 {
            apply(&mut settings, &moves);
            let aster = settings.aster.as_ref().unwrap();
            assert_eq!(aster["emulation"]["titles"], json!({"f:\\new\\a.iso": "Mine"}));
            assert_eq!(aster["emulation"]["reviewArtwork"], json!({"f:\\new\\a.iso": {"cover": "new"}}));
            assert_eq!(aster["emulation"]["assignments"], json!({"f:\\new\\b.iso": "xbox"}));
            assert_eq!(aster["gameMedia"], json!({"custom:emu-1": {"theme": 1}}));
            assert_eq!(aster["collections"][0]["games"], json!(["custom:emu-1", "steam:10"]));
        }
    }

    #[test]
    fn joining_a_duplicate_keeps_the_hours_and_the_pictures() {
        let mut kept = GameMeta { tracked_minutes: 90, last_played: Some(5), added_at: Some(10), ..Default::default() };
        kept.art.cover = vec!["mine".into()];
        let mut other = GameMeta { favorite: true, tracked_minutes: 5, last_played: Some(9), added_at: Some(20), ..Default::default() };
        other.art.cover = vec!["other".into()];
        other.art.hero = vec!["hero".into()];
        join_meta(&mut kept, other);
        assert!(kept.favorite);
        assert_eq!((kept.tracked_minutes, kept.last_played, kept.added_at), (95, Some(9), Some(10)));
        assert_eq!((kept.art.cover, kept.art.hero), (vec!["mine".to_owned()], vec!["hero".to_owned()]));
    }
}
