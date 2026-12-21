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

/// Legacy's settings file (Decky's settings folder for the plugin, "Nexus Mods").
pub fn find() -> Option<PathBuf> {
    let home = std::env::var_os("USERPROFILE").map(PathBuf::from)?;
    let settings = home.join("homebrew").join("settings");
    for name in ["Nexus Mods", "Nexus-Mods", "Eternal Forge", "eternal-forge", "Forge"] {
        let file = settings.join(name).join("settings.json");
        if file.is_file() { return Some(file); }
    }
    None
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

#[derive(Deserialize, Clone, Debug, Default)]
#[serde(default, rename_all = "camelCase")]
pub struct LibraryGame { pub id: String, pub name: String, pub dir: Option<String>, pub appid: Option<u32> }

fn text(value: &Value, key: &str) -> String { value.get(key).and_then(|v| v.as_str().map(str::to_owned).or_else(|| v.as_u64().map(|n| n.to_string()))).unwrap_or_default() }

/// Turns Legacy's records into Forge's, matched to the games in Core's library. Mods stay where they are: Forge
/// moves them into staging the next time that game's mods change. (games matched, mods taken, domains not matched)
pub fn import(library: &[LibraryGame]) -> Result<(usize, usize, Vec<String>), String> {
    let path = find().ok_or("Forge Legacy's settings file isn't on this PC")?;
    let installed = read_installed(&path)?.unwrap_or(Value::Null);
    let Some(domains) = installed.as_object() else {
        let _guard = super::game::ops();
        store::change(|db| { db.legacy_done = true; Ok(()) })?;
        return Ok((0, 0, Vec::new()));
    };
    let mut unmatched = Vec::new();
    let mut games: Vec<GameRec> = Vec::new();
    let mut taken = 0;
    for (domain, records) in domains {
        let game = library.iter().find(|game| super::rules::curated(game.appid).is_some_and(|c| c.domain == domain))
            .or_else(|| library.iter().find(|game| super::rules::domain_guess(&game.name) == *domain));
        let Some(game) = game.filter(|game| game.dir.as_deref().is_some_and(|dir| Path::new(dir).is_dir())) else { unmatched.push(domain.clone()); continue };
        let dir = PathBuf::from(game.dir.clone().unwrap_or_default());
        let mut record = GameRec { id: game.id.clone(), name: game.name.clone(), dir: dir.to_string_lossy().into_owned(), appid: game.appid,
            domain: Some(domain.clone()), kind: "pc".into(), ..Default::default() };
        record.ensure_profiles(false);
        let (_, mods_dir) = super::rules::mods_dir(game.appid, &dir);
        for (key, legacy) in records.as_object().cloned().unwrap_or_default() {
            let base = legacy.get("base").and_then(Value::as_str).map(PathBuf::from).filter(|base| base.starts_with(&dir)).unwrap_or_else(|| dir.clone());
            let target = text(&legacy, "target");
            let prefix = base.strip_prefix(&dir).map(|p| p.to_string_lossy().replace('\\', "/")).unwrap_or_default();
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
                record.placed.insert(places::key(&file.rel), Placed { mod_id: id.clone(), how: "legacy".into(), size: file.size, modified: places::modified(&places::join(&dir, &file.rel)) });
            }
            let mod_id: Option<u64> = legacy.get("mod_id").and_then(Value::as_u64).filter(|id| *id > 0);
            if !present.is_empty() { if let Some(profile) = record.profiles.iter_mut().find(|profile| profile.name == MODDED) { profile.enabled.push(id.clone()); } }
            record.mods.push(ModRec {
                id: id.clone(), name, version: text(&legacy, "version"), source: if mod_id.is_some() { "nexus".into() } else { "legacy".into() },
                source_ref: SourceRef { mod_id, file_id: legacy.get("file_id").and_then(Value::as_u64), domain: Some(domain.clone()), ..Default::default() },
                kind: super::anticheat::kind_of(&files).into(), place: "files".into(), staged: id.clone(),
                size: present.iter().map(|file| file.size).sum(), files: present, added_at: places::now(), legacy: true,
                warning: Some("Brought over from Forge Legacy.".into()), ..Default::default()
            });
            taken += 1;
        }
        if !record.mods.is_empty() { games.push(record); }
    }
    let matched = games.len();
    let _guard = super::game::ops();
    store::change(|db| {
        for game in games {
            match db.games.get_mut(&game.id) {
                // A game Forge already knows keeps its own records; Legacy's mods join the end of its list.
                Some(existing) => {
                    for entry in game.mods {
                        if existing.mods.iter().any(|m| m.name == entry.name) { continue; }
                        for file in &entry.files { existing.placed.entry(places::key(&file.rel)).or_insert_with(|| Placed { mod_id: entry.id.clone(), how: "legacy".into(), size: file.size, modified: 0 }); }
                        existing.mods.push(entry);
                    }
                }
                None => { db.games.insert(game.id.clone(), game); }
            }
        }
        db.legacy_done = true;
        Ok(())
    })?;
    crate::log::info(&format!("[core] forge: brought over {taken} mod(s) for {matched} game(s) from Forge Legacy's list; {} not matched", unmatched.len()));
    Ok((matched, taken, unmatched))
}

#[cfg(test)]
mod tests {
    use super::*;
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
