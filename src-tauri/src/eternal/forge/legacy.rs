//! Moving from Forge Legacy (spec, "Moving from Forge Legacy"; Vonn's call, 20 Dec): Core reads only Legacy's list
//! of placed mods (`installed`) from its settings file, once, after the on-screen yes. A streaming reader takes
//! that one field; every other field, the Nexus key included, is skipped byte by byte as it's read: never parsed
//! into a value, held, logged or copied. Core never writes to Legacy's file.

use super::places;
use super::store::{self, GameRec, ModFile, ModRec, Placed, SourceRef, MODDED};
use serde::Deserialize;
use serde_json::Value;
use std::io::{BufReader, Read};
use std::path::{Path, PathBuf};

/// Forge Legacy's settings folders, oldest name first. Forge Legacy 1.22.0 moved from "Nexus Mods" to "eternal-forge"
/// and *copied* the old folder, leaving the old list behind, frozen.
const FOLDERS: [&str; 5] = ["Nexus Mods", "Nexus-Mods", "Eternal Forge", "eternal-forge", "Forge"];

/// Core 3.0.0 (R3): of the copies of Forge Legacy's list on this PC, the one it wrote last. Before 3.0.0 Core took the
/// first name it found ("Nexus Mods"), which on his PC was the pre-1.22 copy: games set up since were missing.
/// `candidates`: (folder name, modified time); ties go to the later name in `FOLDERS` (eternal-forge over Nexus Mods).
pub fn newest<'a>(candidates: &[(&'a str, std::time::SystemTime)]) -> Option<&'a str> {
    let rank = |name: &str| FOLDERS.iter().position(|folder| *folder == name).unwrap_or(0);
    candidates.iter().max_by(|a, b| a.1.cmp(&b.1).then(rank(a.0).cmp(&rank(b.0)))).map(|(name, _)| *name)
}

/// Legacy's settings file (Decky's settings folder for the plugin): the newest copy.
pub fn find() -> Option<PathBuf> {
    let home = std::env::var_os("USERPROFILE").map(PathBuf::from)?;
    let settings = home.join("homebrew").join("settings");
    let found: Vec<(&str, std::time::SystemTime)> = FOLDERS.iter().filter_map(|name| {
        let meta = std::fs::metadata(settings.join(name).join("settings.json")).ok().filter(|meta| meta.is_file())?;
        Some((*name, meta.modified().unwrap_or(std::time::UNIX_EPOCH)))
    }).collect();
    let name = newest(&found)?;
    Some(settings.join(name).join("settings.json"))
}

struct Stream<R: Read> { inner: BufReader<R>, peeked: Option<u8>, read: u64 }

const LIMIT: u64 = 256 * 1024 * 1024;
const BAD: &str = "Forge Legacy's settings file couldn't be read";

impl<R: Read> Stream<R> {
    fn next(&mut self) -> Result<Option<u8>, String> {
        if let Some(byte) = self.peeked.take() { return Ok(Some(byte)); }
        let mut one = [0u8; 1];
        match self.inner.read(&mut one) {
            Ok(0) => Ok(None),
            Ok(_) => { self.read += 1; if self.read > LIMIT { return Err(BAD.into()); } Ok(Some(one[0])) }
            Err(_) => Err(BAD.into()),
        }
    }
    fn peek(&mut self) -> Result<Option<u8>, String> {
        if self.peeked.is_none() { self.peeked = self.next()?; }
        Ok(self.peeked)
    }
    fn skip_space(&mut self) -> Result<(), String> {
        while let Some(byte) = self.peek()? { if byte.is_ascii_whitespace() { self.peeked = None; } else { break; } }
        Ok(())
    }
    fn expect(&mut self, wanted: u8) -> Result<(), String> {
        self.skip_space()?;
        if self.next()? == Some(wanted) { Ok(()) } else { Err(BAD.into()) }
    }
    /// After an opening quote: the string's bytes go to `keep` (escapes included as written) or nowhere.
    fn string(&mut self, mut keep: Option<&mut Vec<u8>>) -> Result<(), String> {
        loop {
            let byte = self.next()?.ok_or(BAD)?;
            if let Some(out) = keep.as_deref_mut() { out.push(byte); }
            match byte {
                b'"' => return Ok(()),
                b'\\' => { let escaped = self.next()?.ok_or(BAD)?; if let Some(out) = keep.as_deref_mut() { out.push(escaped); } }
                _ => {}
            }
        }
    }
    /// Skips one value. With `keep`, its bytes are kept (only ever for `installed`).
    fn value(&mut self, mut keep: Option<&mut Vec<u8>>) -> Result<(), String> {
        self.skip_space()?;
        let mut depth = 0usize;
        loop {
            let byte = self.next()?.ok_or(BAD)?;
            if let Some(out) = keep.as_deref_mut() { out.push(byte); if out.len() > 64 * 1024 * 1024 { return Err(BAD.into()); } }
            match byte {
                b'"' => { self.string(keep.as_deref_mut())?; if depth == 0 { return Ok(()); } }
                b'{' | b'[' => depth += 1,
                b'}' | b']' => { depth = depth.checked_sub(1).ok_or(BAD)?; if depth == 0 { return Ok(()); } }
                _ if depth == 0 => {
                    // A number, true, false or null: until the next separator.
                    while let Some(next) = self.peek()? {
                        if next == b',' || next == b'}' || next == b']' || next.is_ascii_whitespace() { break; }
                        self.peeked = None;
                        if let Some(out) = keep.as_deref_mut() { out.push(next); }
                    }
                    return Ok(());
                }
                _ => {}
            }
        }
    }
}

/// Reads only the top-level `installed` field. Every other field is skipped unparsed.
pub fn read_installed(path: &Path) -> Result<Option<Value>, String> {
    let file = std::fs::File::open(path).map_err(|_| BAD)?;
    let mut stream = Stream { inner: BufReader::new(file), peeked: None, read: 0 };
    stream.expect(b'{')?;
    let mut installed: Option<Value> = None;
    loop {
        stream.skip_space()?;
        match stream.next()?.ok_or(BAD)? {
            b'}' => break,
            b',' => continue,
            b'"' => {
                // Field names only: short, and nothing secret is in a name.
                let mut name = Vec::new();
                stream.string(Some(&mut name))?;
                name.pop();
                stream.expect(b':')?;
                if name == b"installed" && installed.is_none() {
                    let mut bytes = Vec::new();
                    stream.value(Some(&mut bytes))?;
                    installed = serde_json::from_slice(&bytes).ok();
                } else {
                    stream.value(None)?;
                }
            }
            _ => return Err(BAD.into()),
        }
    }
    Ok(installed)
}

#[derive(Deserialize, Clone, Debug, Default, PartialEq)]
#[serde(default, rename_all = "camelCase")]
pub struct LibraryGame { pub id: String, pub name: String, pub dir: Option<String>, pub appid: Option<u32> }

fn text(value: &Value, key: &str) -> String { value.get(key).and_then(|v| v.as_str().map(str::to_owned).or_else(|| v.as_u64().map(|n| n.to_string()))).unwrap_or_default() }

// ---- Forge Legacy's own name normaliser (eternal-forge py_modules/experimental_games.py, `normalize` and
// `_strip_editions`, `guess_domains`), ported so a game matches the way Forge Legacy matched it. ----

const EDITION_WORDS: [&str; 13] = [
    "definitive edition", "game of the year edition", "goty edition", "enhanced edition", "complete edition", "deluxe edition",
    "anniversary edition", "special edition", "ultimate edition", "remastered", "director's cut", "directors cut", "edition",
];

/// Lower-case letters and digits only; "&" becomes "and", ™ ® © are dropped.
pub fn normalize(name: &str) -> String {
    name.to_lowercase().replace('&', " and ").chars().filter(|ch| ch.is_ascii_alphanumeric()).collect()
}

fn word_char(ch: char) -> bool { ch.is_alphanumeric() || ch == '_' }

/// Removes `phrase` wherever it stands as whole words (Python's `\b...\b`).
fn remove_phrase(text: &str, phrase: &str) -> String {
    let mut out = String::new();
    let mut rest = text;
    while let Some(at) = rest.find(phrase) {
        let before = if at > 0 { rest[..at].chars().last() } else { out.chars().last() };
        let after = rest[at + phrase.len()..].chars().next();
        let bounded = !before.is_some_and(word_char) && !after.is_some_and(word_char);
        out.push_str(&rest[..at]);
        out.push_str(if bounded { " " } else { phrase });
        rest = &rest[at + phrase.len()..];
    }
    out.push_str(rest);
    out
}

/// The name without edition words ("Skyrim Special Edition" → "skyrim").
pub fn strip_editions(name: &str) -> String {
    let mut text: String = name.to_lowercase().chars().filter(|ch| !matches!(ch, '™' | '®' | '©'))
        .map(|ch| if matches!(ch, '-' | ':' | '–' | '—') { ' ' } else { ch }).collect();
    for phrase in EDITION_WORDS { text = remove_phrase(&text, phrase); }
    normalize(&text)
}

/// The Nexus domains a library name may stand for, best first: Forge Legacy's own guesses, plus the name before
/// Capcom's two spaces ("RESIDENT EVIL 2  BIOHAZARD RE2") and the name without a trailing year in brackets.
pub fn domain_keys(name: &str) -> Vec<String> {
    let mut names = vec![name.trim().to_owned()];
    if let Some((first, _)) = name.trim().split_once("  ") { names.push(first.to_owned()); }
    let mut keys: Vec<String> = Vec::new();
    let mut add = |key: String| if !key.is_empty() && !keys.contains(&key) { keys.push(key); };
    for name in &names {
        add(normalize(name));
        add(strip_editions(name));
        let trimmed = name.trim_end();
        if trimmed.ends_with(')') {
            if let Some(open) = trimmed.rfind('(') {
                let inside = &trimmed[open + 1..trimmed.len() - 1];
                // Forge Legacy's `\((19|20)\d\d\)$`.
                if inside.len() == 4 && inside.chars().all(|ch| ch.is_ascii_digit()) && (inside.starts_with("19") || inside.starts_with("20")) {
                    add(normalize(&trimmed[..open]));
                }
            }
        }
        // "Marvel's Midnight Suns" → "midnightsuns" (Forge Legacy's `guess_domains`).
        let words: Vec<String> = name.to_lowercase().replace('\'', "").split(|ch: char| !ch.is_ascii_alphanumeric())
            .filter(|word| !word.is_empty()).map(str::to_owned).collect();
        if words.len() > 1 { add(words[1..].concat()); }
    }
    keys
}

/// A Nexus domain with a trailing year taken off ("residentevil22019" → "residentevil2"), for a weaker match.
fn domain_without_year(domain: &str) -> Option<&str> {
    let cut = domain.len().checked_sub(4)?;
    if !domain.is_char_boundary(cut) { return None; }
    let (head, tail) = domain.split_at(cut);
    let year: u32 = tail.parse().ok()?;
    ((1980..=2035).contains(&year) && !head.is_empty()).then_some(head)
}

/// Case and slash-insensitive: `path` relative to the folder `dir` ("" for the folder itself, `/` between parts), or
/// None when it isn't inside. Forge Legacy wrote `base` in whatever case Python had, so a plain `strip_prefix` missed
/// "d:/steamlibrary/..." against Core's "D:\\SteamLibrary\\..." and placed the files at the game's root.
fn rel_under(path: &str, dir: &str) -> Option<String> {
    let path = path.replace('/', "\\");
    let path = path.trim_end_matches('\\');
    let dir = dir.replace('/', "\\");
    let dir = dir.trim_end_matches('\\');
    if dir.is_empty() || path.len() < dir.len() || !path.is_char_boundary(dir.len()) { return None; }
    let (head, rest) = path.split_at(dir.len());
    if head.to_lowercase() != dir.to_lowercase() || !(rest.is_empty() || rest.starts_with('\\')) { return None; }
    Some(rest.trim_start_matches('\\').replace('\\', "/"))
}

fn under(path: &str, dir: &str) -> bool { rel_under(path, dir).is_some() }

/// How a domain was matched to a game, for the log.
#[derive(Clone, Copy, Debug, PartialEq, Eq)]
pub enum How { Folder, Curated, Name, Files, Picked }

impl How {
    fn words(self) -> &'static str {
        match self { How::Folder => "install folder", How::Curated => "known game", How::Name => "name", How::Files => "its files", How::Picked => "picked by you" }
    }
}

/// The files a domain's records name, relative to the game's folder (records without a `base` are relative to it).
fn record_files(records: &Value) -> Vec<String> {
    let mut out = Vec::new();
    for record in records.as_object().map(|map| map.values().collect::<Vec<_>>()).unwrap_or_default() {
        if record.get("base").and_then(Value::as_str).is_some() { continue; }
        let target = text(record, "target");
        for rel in record.get("files").and_then(Value::as_array).into_iter().flatten().filter_map(Value::as_str) {
            let joined = if target.is_empty() || target == "." { rel.to_owned() } else { format!("{target}/{rel}") };
            if let Some(clean) = places::clean_rel(&joined) { out.push(clean); }
        }
    }
    out
}

/// Core 3.0.0 (R3): which library game a domain's records belong to, in this order:
/// 1. a record's absolute `base` lies in the game's install folder (the longest folder wins);
/// 2. a known game with that Nexus domain;
/// 3. Forge Legacy's own name rules (editions, "&", ™, Capcom's names, years);
/// 4. the records' files are there in the game's folder (the game with the most, if only one has the most).
/// Games whose folder isn't there (`exists`) are never picked.
pub fn match_game<'a>(domain: &str, records: &Value, library: &'a [LibraryGame], exists: &dyn Fn(&Path) -> bool) -> Option<(&'a LibraryGame, How)> {
    let usable: Vec<&LibraryGame> = library.iter().filter(|game| game.dir.as_deref().is_some_and(|dir| exists(Path::new(dir)))).collect();
    let bases: Vec<&str> = records.as_object().map(|map| map.values().filter_map(|record| record.get("base").and_then(Value::as_str)).collect()).unwrap_or_default();
    let by_folder = usable.iter().filter(|game| bases.iter().any(|base| under(base, game.dir.as_deref().unwrap_or_default())))
        .max_by_key(|game| game.dir.as_deref().unwrap_or_default().len());
    if let Some(game) = by_folder { return Some((game, How::Folder)); }
    if let Some(game) = usable.iter().find(|game| super::rules::curated(game.appid).is_some_and(|c| c.domain == domain)) { return Some((game, How::Curated)); }
    let wanted = normalize(domain);
    if let Some(game) = usable.iter().find(|game| domain_keys(&game.name).contains(&wanted)) { return Some((game, How::Name)); }
    if let Some(bare) = domain_without_year(&wanted) {
        if let Some(game) = usable.iter().find(|game| domain_keys(&game.name).iter().any(|key| key == bare)) { return Some((game, How::Name)); }
    }
    let files = record_files(records);
    if files.is_empty() { return None; }
    let sample: Vec<&String> = files.iter().take(24).collect();
    let mut scored: Vec<(usize, &LibraryGame)> = usable.iter().map(|game| {
        let dir = Path::new(game.dir.as_deref().unwrap_or_default());
        (sample.iter().filter(|rel| exists(&places::join(dir, rel))).count(), *game)
    }).filter(|(hits, _)| *hits > 0).collect();
    scored.sort_by(|a, b| b.0.cmp(&a.0));
    match scored.as_slice() {
        [(best, game), rest @ ..] if rest.first().map_or(true, |(next, _)| next < best) => Some((game, How::Files)),
        _ => None,
    }
}

/// Builds Forge's record of one game from Legacy's records for one domain. (record, mods taken)
fn build(game: &LibraryGame, domain: &str, records: &Value) -> (GameRec, usize) {
    let dir = PathBuf::from(game.dir.clone().unwrap_or_default());
    let mut record = GameRec { id: game.id.clone(), name: game.name.clone(), dir: dir.to_string_lossy().into_owned(), appid: game.appid,
        domain: Some(domain.to_owned()), kind: "pc".into(), ..Default::default() };
    record.ensure_profiles(false);
    let (_, mods_dir) = super::rules::mods_dir(game.appid, &dir);
    let mut taken = 0;
    for (key, legacy) in records.as_object().cloned().unwrap_or_default() {
        // A `base` outside the game's folder (or none) means the files are relative to the folder itself.
        let prefix = legacy.get("base").and_then(Value::as_str).and_then(|base| rel_under(base, &dir.to_string_lossy())).unwrap_or_default();
        let target = text(&legacy, "target");
        let join = |rel: &str| -> Option<String> {
            let mut parts = Vec::new();
            if !prefix.is_empty() { parts.push(prefix.clone()); }
            if !target.is_empty() && target != "." { parts.push(target.clone()); }
            parts.push(rel.to_owned());
            places::clean_rel(&parts.join("/"))
        };
        let mut files: Vec<String> = legacy.get("files").and_then(Value::as_array).map(|list| list.iter().filter_map(Value::as_str).filter_map(|rel| join(rel)).collect()).unwrap_or_default();
        if files.is_empty() && text(&legacy, "mode") == "folder" {
            let folder_rel = if mods_dir.is_empty() { key.clone() } else { format!("{mods_dir}/{key}") };
            files = places::files_under(&places::join(&dir, &folder_rel)).into_iter().filter_map(|rel| places::clean_rel(&format!("{folder_rel}/{rel}"))).collect();
        }
        if files.is_empty() { continue; }
        let name = Some(text(&legacy, "name")).filter(|n| !n.is_empty()).unwrap_or_else(|| key.clone());
        let id = places::new_id(&name);
        let present: Vec<ModFile> = files.iter().filter_map(|rel| {
            let path = places::join(&dir, rel);
            std::fs::metadata(&path).ok().filter(|meta| meta.is_file()).map(|meta| ModFile { rel: rel.clone(), size: meta.len(), hash: None })
        }).collect();
        for file in &present {
            record.placed.insert(places::key(&file.rel), Placed { mod_id: id.clone(), how: "legacy".into(), size: file.size, modified: places::modified(&places::join(&dir, &file.rel)), ..Default::default() });
        }
        let mod_id: Option<u64> = legacy.get("mod_id").and_then(Value::as_u64).filter(|id| *id > 0);
        if !present.is_empty() { if let Some(profile) = record.profiles.iter_mut().find(|profile| profile.name == MODDED) { profile.enabled.push(id.clone()); } }
        record.mods.push(ModRec {
            id: id.clone(), name, version: text(&legacy, "version"), source: if mod_id.is_some() { "nexus".into() } else { "legacy".into() },
            source_ref: SourceRef { mod_id, file_id: legacy.get("file_id").and_then(Value::as_u64), domain: Some(domain.to_owned()), ..Default::default() },
            kind: super::anticheat::kind_of(&files).into(), place: "files".into(), staged: id.clone(),
            size: present.iter().map(|file| file.size).sum(), files: present, added_at: places::now(), legacy: true,
            warning: Some("Brought over from Forge Legacy.".into()), ..Default::default()
        });
        taken += 1;
    }
    (record, taken)
}

/// Adds the built records to Forge's list. A game Forge already knows keeps its own records; Legacy's mods join the
/// end of its list, and a mod with the same name isn't added twice (so bringing them over again is safe).
fn merge(games: Vec<GameRec>) -> Result<(), String> {
    let _guard = super::game::ops();
    store::change(|db| {
        for game in games {
            match db.games.get_mut(&game.id) {
                Some(existing) => {
                    if existing.domain.is_none() { existing.domain = game.domain.clone(); }
                    // Core 3.4.0 (code check notes N0092, N1277): a mod Legacy had on stays on in the game Forge already knew.
                    let on: Vec<String> = game.profiles.iter().find(|profile| profile.name == MODDED).map(|profile| profile.enabled.clone()).unwrap_or_default();
                    for entry in game.mods {
                        if existing.mods.iter().any(|m| m.name == entry.name) { continue; }
                        if on.contains(&entry.id) {
                            if let Some(profile) = existing.profiles.iter_mut().find(|profile| profile.name == MODDED) {
                                if !profile.enabled.contains(&entry.id) { profile.enabled.push(entry.id.clone()); }
                            }
                        }
                        for file in &entry.files { existing.placed.entry(places::key(&file.rel)).or_insert_with(|| Placed { mod_id: entry.id.clone(), how: "legacy".into(), size: file.size, modified: 0, ..Default::default() }); }
                        existing.mods.push(entry);
                    }
                }
                None => { db.games.insert(game.id.clone(), game); }
            }
        }
        db.legacy_done = true;
        Ok(())
    })
}

/// A domain Core couldn't match: its Nexus name and how many mods Forge Legacy placed for it.
#[derive(serde::Serialize, Clone, Debug, Default, PartialEq)]
#[serde(rename_all = "camelCase")]
pub struct Leftover { pub domain: String, pub mods: usize }

/// What one run brought over.
#[derive(Debug, Default)]
pub struct Imported { pub games: usize, pub mods: usize, pub leftovers: Vec<Leftover> }

fn read_list() -> Result<(PathBuf, Value), String> {
    let path = find().ok_or("Forge Legacy's settings file isn't on this PC")?;
    let installed = read_installed(&path)?.unwrap_or(Value::Null);
    Ok((path, installed))
}

/// Which copy was read, by its folder's name and date only (never anything from inside it).
fn describe(path: &Path) -> String {
    let folder = path.parent().and_then(Path::file_name).map(|name| name.to_string_lossy().into_owned()).unwrap_or_default();
    let date = std::fs::metadata(path).ok().and_then(|meta| meta.modified().ok())
        .and_then(|time| time.duration_since(std::time::UNIX_EPOCH).ok()).map(|age| age.as_secs()).unwrap_or(0);
    format!("{folder}\\settings.json (changed at {date})")
}

/// Turns Legacy's records into Forge's, matched to the games in Core's library. Mods stay where they are: Forge
/// moves them into staging the next time that game's mods change. Runs again safely ("Bring over Forge Legacy's mods
/// again" in Settings).
pub fn import(library: &[LibraryGame]) -> Result<Imported, String> {
    let (path, installed) = read_list()?;
    let Some(domains) = installed.as_object() else {
        crate::log::info(&format!("[core:forge] Forge Legacy: {} has no placed mods", describe(&path)));
        let _guard = super::game::ops();
        store::change(|db| { db.legacy_done = true; Ok(()) })?;
        return Ok(Imported::default());
    };
    crate::log::info(&format!("[core:forge] Forge Legacy: reading {}, {} game(s) listed, {} library game(s) to match",
        describe(&path), domains.len(), library.len()));
    let exists = |path: &Path| path.exists();
    let mut out = Imported::default();
    let mut games: Vec<GameRec> = Vec::new();
    for (domain, records) in domains {
        let count = records.as_object().map_or(0, |map| map.len());
        let Some((game, how)) = match_game(domain, records, library, &exists) else {
            out.leftovers.push(Leftover { domain: domain.clone(), mods: count });
            continue;
        };
        let (record, taken) = build(game, domain, records);
        crate::log::info(&format!("[core:forge] Forge Legacy: {domain} is {} (by {}), {taken} of {count} mod(s)", game.name, how.words()));
        out.mods += taken;
        if !record.mods.is_empty() { games.push(record); }
    }
    out.games = games.len();
    merge(games)?;
    let names: Vec<String> = out.leftovers.iter().map(|left| format!("{} ({})", left.domain, left.mods)).collect();
    crate::log::info(&format!("[core:forge] Forge Legacy: brought over {} mod(s) for {} game(s); {} not matched{}{}",
        out.mods, out.games, out.leftovers.len(), if names.is_empty() { "" } else { ": " }, names.join(", ")));
    Ok(out)
}

/// The "pick the game" sheet's choice: one domain's records brought over for the game he picked.
pub fn assign(domain: &str, game: &LibraryGame) -> Result<usize, String> {
    if !game.dir.as_deref().is_some_and(|dir| Path::new(dir).is_dir()) { return Err("That game's folder isn't on this PC".into()); }
    let (_, installed) = read_list()?;
    let records = installed.get(domain).cloned().ok_or("Forge Legacy's list has nothing for that game any more")?;
    let (record, taken) = build(game, domain, &records);
    if !record.mods.is_empty() { merge(vec![record])?; }
    crate::log::info(&format!("[core:forge] Forge Legacy: {domain} is {} ({}), {taken} mod(s)", game.name, How::Picked.words()));
    Ok(taken)
}

#[cfg(test)]
mod tests {
    use super::*;
    fn game(id: &str, name: &str, dir: &str, appid: Option<u32>) -> LibraryGame { LibraryGame { id: id.into(), name: name.into(), dir: Some(dir.into()), appid } }

    #[test]
    fn the_newest_list_wins_and_eternal_forge_breaks_a_tie() {
        use std::time::{Duration, UNIX_EPOCH};
        let old = UNIX_EPOCH + Duration::from_secs(1_700_000_000);
        let new = UNIX_EPOCH + Duration::from_secs(1_760_000_000);
        assert_eq!(newest(&[("Nexus Mods", old), ("eternal-forge", new)]), Some("eternal-forge"));
        assert_eq!(newest(&[("Nexus Mods", new), ("eternal-forge", old)]), Some("Nexus Mods"), "a newer old-name copy is still the newest");
        assert_eq!(newest(&[("Nexus Mods", old), ("eternal-forge", old)]), Some("eternal-forge"));
        assert_eq!(newest(&[]), None);
    }

    #[test]
    fn forge_legacys_name_rules_are_ported() {
        assert_eq!(normalize("Baldur's Gate 3"), "baldursgate3");
        assert_eq!(normalize("Ratchet & Clank™: Rift Apart"), "ratchetandclankriftapart");
        assert_eq!(strip_editions("The Witcher 3: Wild Hunt - Game of the Year Edition"), "thewitcher3wildhunt");
        assert_eq!(strip_editions("Skyrim Special Edition"), "skyrim");
        assert_eq!(strip_editions("Editions Galore"), "editionsgalore", "only whole words go");
        let keys = domain_keys("RESIDENT EVIL 2  BIOHAZARD RE2");
        assert!(keys.contains(&"residentevil2".to_owned()), "{keys:?}");
        assert!(domain_keys("Marvel's Midnight Suns").contains(&"midnightsuns".to_owned()));
        assert!(domain_keys("Resident Evil 4 (2005)").contains(&"residentevil4".to_owned()));
        assert_eq!(domain_without_year("residentevil22019"), Some("residentevil2"));
        assert_eq!(domain_without_year("witcher3"), None);
    }

    #[test]
    fn games_are_matched_by_folder_then_known_then_name_then_files() {
        let library = vec![
            game("a", "Some Game", r"D:\SteamLibrary\steamapps\common\Some Game", None),
            game("b", "Cyberpunk 2077", r"D:\SteamLibrary\steamapps\common\Cyberpunk 2077", Some(1091500)),
            game("c", "Stardew Valley", r"C:\Games\Stardew Valley", None),
            game("d", "Gone Game", r"E:\Missing", None),
        ];
        let exists = |path: &Path| {
            let text = path.to_string_lossy().replace('/', "\\");
            !text.starts_with(r"E:\") && (text.ends_with("Some Game") || text.ends_with("Cyberpunk 2077") || text.ends_with("Stardew Valley")
                || text.ends_with(r"Some Game\bin\x64\mod.dll"))
        };
        let folder = serde_json::json!({ "m": { "base": r"d:/steamlibrary/steamapps/common/some game/bin", "files": ["x.pak"] } });
        assert_eq!(match_game("anything", &folder, &library, &exists).map(|(g, how)| (g.id.as_str(), how)), Some(("a", How::Folder)));
        let named = serde_json::json!({ "m": { "files": ["nope.dll"] } });
        assert_eq!(match_game("stardewvalley", &named, &library, &exists).map(|(g, how)| (g.id.as_str(), how)), Some(("c", How::Name)));
        let by_files = serde_json::json!({ "m": { "target": "bin/x64", "files": ["mod.dll"] } });
        assert_eq!(match_game("someslug", &by_files, &library, &exists).map(|(g, how)| (g.id.as_str(), how)), Some(("a", How::Files)));
        assert_eq!(match_game("gonegame", &named, &library, &exists), None, "a game whose folder is gone is never picked");
        assert_eq!(match_game("unknown", &named, &library, &exists), None);
    }

    #[test]
    fn a_base_in_another_case_still_lands_under_the_game() {
        assert_eq!(rel_under(r"d:/steamlibrary/steamapps/common/some game/bin", r"D:\SteamLibrary\steamapps\common\Some Game").as_deref(), Some("bin"));
        assert_eq!(rel_under(r"D:\Games\Some Game\", r"D:\Games\Some Game").as_deref(), Some(""));
        assert_eq!(rel_under(r"D:\Games\Some Game 2\bin", r"D:\Games\Some Game"), None, "a sibling folder with a longer name");
        assert_eq!(rel_under(r"C:\Other", r"D:\Games\Some Game"), None);
    }

    #[test]
    fn only_installed_is_read() {
        let dir = std::env::temp_dir().join(format!("core-legacy-{}", std::process::id()));
        std::fs::create_dir_all(&dir).unwrap();
        let file = dir.join("settings.json");
        std::fs::write(&file, r#"{"api_key": "sec\"ret", "n": 12, "flags": [true, {"a": null}], "installed": {"x": {"k": {"files": ["a.esp"]}}}, "z": false}"#).unwrap();
        let installed = read_installed(&file).unwrap().unwrap();
        assert_eq!(installed["x"]["k"]["files"][0], "a.esp");
        let _ = std::fs::remove_dir_all(&dir);
    }
}
