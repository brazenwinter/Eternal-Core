//! Core 2.3.0: Steam's own type for each installed app (Game, Tool, Application, Config, …), read from Steam's local
//! cache `appcache\appinfo.vdf`. Quick Resume, the Home rail and Now Playing leave out what Steam itself calls a tool or
//! an application (src/eternal/steamTypes.ts, `isTool` in src/eternal/utilities.ts), instead of a hand-kept list.
//!
//! The file is binary (v27, v28 and v29, the last with a string table at the end). Only the entries asked for are read;
//! every other entry is skipped by its size, so a 100+ MB cache costs one pass of seeks. Local and offline: no network,
//! no account, nothing written.
use std::collections::{HashMap, HashSet};
use std::fs::File;
use std::io::{BufReader, Read, Seek, SeekFrom};
use std::path::Path;
use std::sync::Mutex;
use std::time::SystemTime;

const MAGIC_27: u32 = 0x0756_4427;
const MAGIC_28: u32 = 0x0756_4428;
const MAGIC_29: u32 = 0x0756_4429;

/// What a previous read found, for the same file (by its modified time). An id Steam doesn't list maps to "".
static CACHE: Mutex<Option<(SystemTime, HashMap<u32, String>)>> = Mutex::new(None);

/// Steam's type for each id asked for, lower case ("game", "tool", "application", …). Ids Steam's cache doesn't hold
/// are left out. An empty answer when Steam or its cache isn't there.
#[tauri::command]
pub async fn steam_app_types(ids: Vec<u32>) -> HashMap<u32, String> {
    if ids.is_empty() || ids.len() > 20_000 { return HashMap::new(); }
    tauri::async_runtime::spawn_blocking(move || types_for(&ids)).await.unwrap_or_default()
}

fn types_for(ids: &[u32]) -> HashMap<u32, String> {
    let Some(root) = crate::library::steam::steam_root() else { return HashMap::new() };
    let path = root.join("appcache").join("appinfo.vdf");
    let Ok(stamp) = std::fs::metadata(&path).and_then(|meta| meta.modified()) else {
        crate::log::info("[core:tools] steam types: no appinfo.vdf, tools stay as Core's list has them");
        return HashMap::new();
    };
    let mut cache = CACHE.lock().unwrap_or_else(|poisoned| poisoned.into_inner());
    if cache.as_ref().is_some_and(|(at, _)| *at != stamp) { *cache = None; }
    let known = cache.get_or_insert_with(|| (stamp, HashMap::new()));
    let missing: HashSet<u32> = ids.iter().copied().filter(|id| !known.1.contains_key(id)).collect();
    if !missing.is_empty() {
        let started = std::time::Instant::now();
        match read_types(&path, &missing) {
            Ok((version, found)) => {
                let tools: Vec<String> = found.iter()
                    .filter(|(_, kind)| is_tool_type(kind))
                    .map(|(id, kind)| format!("{id} {kind}"))
                    .collect();
                crate::log::info(&format!(
                    "[core:tools] steam types: v{version}, {} of {} apps found in {} ms; not games: [{}]",
                    found.len(), missing.len(), started.elapsed().as_millis(), tools.join(", ")));
                for id in &missing { known.1.insert(*id, found.get(id).cloned().unwrap_or_default()); }
            }
            Err(reason) => {
                crate::log::warn(&format!("[core:tools] steam types: appinfo.vdf not read ({reason})"));
                return known.1.iter().filter(|(id, kind)| !kind.is_empty() && ids.contains(id)).map(|(id, kind)| (*id, kind.clone())).collect();
            }
        }
    }
    ids.iter().filter_map(|id| known.1.get(id).filter(|kind| !kind.is_empty()).map(|kind| (*id, kind.clone()))).collect()
}

/// Steam's types that aren't something you play. Games, demos, betas (playtests) and mods stay games; an unknown or
/// missing type is never a tool.
pub fn is_tool_type(kind: &str) -> bool {
    matches!(kind.to_ascii_lowercase().as_str(),
        "tool" | "application" | "config" | "music" | "video" | "media" | "hardware" | "plugin" | "dlc"
            | "series" | "episode" | "guide" | "comic" | "advertising")
}

/// Core 3.2.0 (tour C3): Steam apps that are never games, known without reading Steam's cache: Lossless Scaling
/// (eternal/lossless.rs) and Steamworks' shared redistributables.
const KNOWN_TOOLS: &[u32] = &[993090, 228980];
/// Ids already handed to a background read, so each is read once.
static ASKED: Mutex<Option<HashSet<u32>>> = Mutex::new(None);
/// What each background read found (tool or not), kept for the run: CACHE is dropped whenever Steam rewrites appinfo.vdf,
/// and ASKED never reads an id twice, so without this an id would count as a game for the rest of the run.
static RESOLVED: Mutex<Option<HashMap<u32, bool>>> = Mutex::new(None);

/// Core 3.2.0 (tour C3): whether a running item (`steam:<appid>`) is a Steam tool or application rather than a game, so
/// things that pause "while a game runs" (the controllers' battery reading) don't pause for Lossless Scaling. Never reads
/// the file on the caller's thread: an id not in the cache yet counts as a game this time and is read in the background.
pub fn running_is_tool(id: &str) -> bool {
    let Some(appid) = id.strip_prefix("steam:").and_then(|number| number.parse::<u32>().ok()) else { return false };
    if KNOWN_TOOLS.contains(&appid) { return true; }
    // Core 3.4.0: never waits for a read of appinfo.vdf in progress (types_for holds CACHE through it): busy reads as not
    // known yet, like a fresh id.
    let cached = CACHE.try_lock().ok().and_then(|cache| cache.as_ref().and_then(|(_, known)| known.get(&appid).cloned()));
    if let Some(kind) = cached { return is_tool_type(&kind); }
    if let Some(tool) = RESOLVED.lock().ok().and_then(|resolved| resolved.as_ref().and_then(|map| map.get(&appid).copied())) { return tool; }
    let fresh = ASKED.lock().map(|mut asked| asked.get_or_insert_with(HashSet::new).insert(appid)).unwrap_or(false);
    if fresh {
        let _ = std::thread::Builder::new().name("core-steam-type".into()).spawn(move || {
            if let Some(kind) = types_for(&[appid]).get(&appid) {
                let tool = is_tool_type(kind);
                if let Ok(mut resolved) = RESOLVED.lock() { resolved.get_or_insert_with(HashMap::new).insert(appid, tool); }
            }
        });
    }
    false
}

fn read_types(path: &Path, wanted: &HashSet<u32>) -> Result<(u32, HashMap<u32, String>), String> {
    let file = File::open(path).map_err(|error| error.to_string())?;
    read_from(BufReader::with_capacity(256 * 1024, file), wanted)
}

fn read_from<R: Read + Seek>(reader: R, wanted: &HashSet<u32>) -> Result<(u32, HashMap<u32, String>), String> {
    let (version, strings, blocks) = read_blocks(reader, wanted)?;
    let found = blocks.into_iter()
        .filter_map(|(appid, data)| common_type(&data, strings.as_deref()).map(|kind| (appid, kind.to_ascii_lowercase())))
        .collect();
    Ok((version, found))
}

/// The file's format version, its string table (v29) and the binary key values of each entry asked for (the bytes
/// after its fixed fields). Core 3.1.0: shared with steam_size.rs (a game's size before it downloads).
pub(crate) fn read_blocks<R: Read + Seek>(mut reader: R, wanted: &HashSet<u32>) -> Result<(u32, Option<Vec<String>>, HashMap<u32, Vec<u8>>), String> {
    let magic = u32_le(&mut reader).map_err(|_| "too short".to_string())?;
    let version = match magic {
        MAGIC_27 => 27,
        MAGIC_28 => 28,
        MAGIC_29 => 29,
        other => return Err(format!("unknown format {other:#010x}")),
    };
    let _universe = u32_le(&mut reader).map_err(|error| error.to_string())?;
    let strings = if version >= 29 {
        let offset = u64_le(&mut reader).map_err(|error| error.to_string())?;
        let back = reader.stream_position().map_err(|error| error.to_string())?;
        reader.seek(SeekFrom::Start(offset)).map_err(|error| error.to_string())?;
        let table = string_table(&mut reader)?;
        reader.seek(SeekFrom::Start(back)).map_err(|error| error.to_string())?;
        Some(table)
    } else {
        None
    };
    // Fixed fields before each entry's data: info state, last updated, PICS token, text SHA-1, change number, and
    // since v28 the binary data's SHA-1.
    let fixed: usize = if version >= 28 { 60 } else { 40 };
    let mut found = HashMap::new();
    loop {
        let Ok(appid) = u32_le(&mut reader) else { break };
        if appid == 0 { break; }
        let size = u32_le(&mut reader).map_err(|error| error.to_string())? as usize;
        if !wanted.contains(&appid) || size <= fixed {
            // Core 3.4.0: read past it rather than seek: BufReader's seek throws its 256 KB buffer away every time, so
            // skipping thousands of small entries read the file many times over.
            std::io::copy(&mut (&mut reader).take(size as u64), &mut std::io::sink()).map_err(|error| error.to_string())?;
            continue;
        }
        if size > 64 * 1024 * 1024 { return Err(format!("entry {appid} too large")); }
        let mut block = vec![0u8; size];
        reader.read_exact(&mut block).map_err(|error| error.to_string())?;
        found.insert(appid, block.split_off(fixed));
        if found.len() == wanted.len() { break; }
    }
    Ok((version, strings, found))
}

/// Core 3.1.0: the path of Steam's local app info cache, when Steam is installed.
pub(crate) fn appinfo_path() -> Option<std::path::PathBuf> {
    Some(crate::library::steam::steam_root()?.join("appcache").join("appinfo.vdf"))
}

fn string_table<R: Read>(reader: &mut R) -> Result<Vec<String>, String> {
    let count = u32_le(reader).map_err(|error| error.to_string())? as usize;
    if count > 4_000_000 { return Err("string table too large".into()); }
    let mut rest = Vec::new();
    reader.read_to_end(&mut rest).map_err(|error| error.to_string())?;
    let mut table = Vec::with_capacity(count);
    let mut at = 0;
    while table.len() < count {
        let (text, next) = cstring(&rest, at).ok_or("string table cut short")?;
        table.push(text);
        at = next;
    }
    Ok(table)
}

/// `appinfo › common › type` in one entry's binary key values, if it's there.
fn common_type(data: &[u8], strings: Option<&[String]>) -> Option<String> { common_value(data, strings, "type") }

/// `appinfo › common › <name>` in one entry's binary key values, if it's a string there. Core 3.4.0: also the release state
/// (new_games.rs, "preloadonly" when an owned game can be preloaded).
pub(crate) fn common_value(data: &[u8], strings: Option<&[String]>, name: &str) -> Option<String> {
    value_at(data, strings, &["appinfo", "common"], name)
}

/// Core 3.5.0: a string value at any depth of one entry's binary key values (`appinfo › common › category › category_8`,
/// Steam's mark for a game Valve Anti-Cheat protects, read by the shared anti-cheat check in anticheat.rs).
pub(crate) fn value_at(data: &[u8], strings: Option<&[String]>, at_path: &[&str], name: &str) -> Option<String> {
    let mut path: Vec<String> = Vec::new();
    let mut at = 0;
    loop {
        let kind = *data.get(at)?;
        at += 1;
        if kind == 0x08 || kind == 0x0B {
            if path.pop().is_none() { return None; }
            continue;
        }
        let key = match strings {
            Some(table) => {
                let index = u32::from_le_bytes(data.get(at..at + 4)?.try_into().ok()?) as usize;
                at += 4;
                table.get(index)?.clone()
            }
            None => {
                let (text, next) = cstring(data, at)?;
                at = next;
                text
            }
        };
        match kind {
            0x00 => {
                if path.len() > 32 { return None; }
                path.push(key);
            }
            0x01 => {
                let (text, next) = cstring(data, at)?;
                at = next;
                if path.len() == at_path.len() && key.eq_ignore_ascii_case(name)
                    && path.iter().zip(at_path).all(|(have, want)| have.eq_ignore_ascii_case(want)) {
                    return Some(text);
                }
            }
            0x02 | 0x03 | 0x04 | 0x06 => at += 4,
            0x07 | 0x0A => at += 8,
            0x05 => {
                // A wide string: UTF-16 up to a zero unit.
                loop {
                    let unit = data.get(at..at + 2)?;
                    at += 2;
                    if unit == [0, 0] { break; }
                }
            }
            _ => return None,
        }
        if at > data.len() { return None; }
    }
}

fn cstring(data: &[u8], at: usize) -> Option<(String, usize)> {
    let rest = data.get(at..)?;
    let end = rest.iter().position(|byte| *byte == 0)?;
    Some((String::from_utf8_lossy(&rest[..end]).into_owned(), at + end + 1))
}

fn u32_le<R: Read>(reader: &mut R) -> std::io::Result<u32> {
    let mut bytes = [0u8; 4];
    reader.read_exact(&mut bytes)?;
    Ok(u32::from_le_bytes(bytes))
}

fn u64_le<R: Read>(reader: &mut R) -> std::io::Result<u64> {
    let mut bytes = [0u8; 8];
    reader.read_exact(&mut bytes)?;
    Ok(u64::from_le_bytes(bytes))
}

#[cfg(test)]
mod tests {
    use super::*;
    use std::io::Cursor;

    #[test]
    fn lossless_scaling_is_a_tool_not_a_game() {
        // Tour C3: Lossless Scaling ran all session and paused the controllers' battery reading.
        assert!(running_is_tool("steam:993090"));
        assert!(!running_is_tool("app:core"), "only Steam ids");
        assert!(!running_is_tool("custom:snes:1"));
        assert!(!running_is_tool("steam:notanumber"));
    }

    /// Binary key values for `appinfo { appid 1, common { name, type }, extended { a } }`, keys written by `key`.
    fn entry_vdf(name: &str, kind: &str, key: &mut dyn FnMut(&str) -> Vec<u8>) -> Vec<u8> {
        let mut out = Vec::new();
        out.push(0x00); out.extend(key("appinfo"));
        out.push(0x02); out.extend(key("appid")); out.extend(7u32.to_le_bytes());
        out.push(0x00); out.extend(key("common"));
        out.push(0x01); out.extend(key("name")); out.extend(name.as_bytes()); out.push(0);
        out.push(0x07); out.extend(key("gameid")); out.extend(7u64.to_le_bytes());
        out.push(0x01); out.extend(key("type")); out.extend(kind.as_bytes()); out.push(0);
        out.push(0x08);
        out.push(0x00); out.extend(key("extended"));
        out.push(0x01); out.extend(key("type")); out.extend(b"not this one\0");
        out.push(0x08);
        out.push(0x08);
        out.push(0x08);
        out
    }

    fn entry(appid: u32, fixed: usize, data: &[u8]) -> Vec<u8> {
        let mut out = Vec::new();
        out.extend(appid.to_le_bytes());
        out.extend(((fixed + data.len()) as u32).to_le_bytes());
        out.extend(vec![0u8; fixed]);
        out.extend(data);
        out
    }

    fn file_v28(apps: &[(u32, &str, &str)]) -> Vec<u8> {
        let mut out = Vec::new();
        out.extend(MAGIC_28.to_le_bytes());
        out.extend(1u32.to_le_bytes());
        for (id, name, kind) in apps {
            let data = entry_vdf(name, kind, &mut |key| { let mut k = key.as_bytes().to_vec(); k.push(0); k });
            out.extend(entry(*id, 60, &data));
        }
        out.extend(0u32.to_le_bytes());
        out
    }

    fn file_v29(apps: &[(u32, &str, &str)]) -> Vec<u8> {
        let mut table: Vec<String> = Vec::new();
        let mut body = Vec::new();
        for (id, name, kind) in apps {
            let data = entry_vdf(name, kind, &mut |key| {
                let index = table.iter().position(|t| t == key).unwrap_or_else(|| { table.push(key.to_string()); table.len() - 1 });
                (index as u32).to_le_bytes().to_vec()
            });
            body.extend(entry(*id, 60, &data));
        }
        body.extend(0u32.to_le_bytes());
        let mut out = Vec::new();
        out.extend(MAGIC_29.to_le_bytes());
        out.extend(1u32.to_le_bytes());
        let offset = 16 + body.len() as u64;
        out.extend(offset.to_le_bytes());
        out.extend(body);
        out.extend((table.len() as u32).to_le_bytes());
        for text in &table { out.extend(text.as_bytes()); out.push(0); }
        out
    }

    fn wanted(ids: &[u32]) -> HashSet<u32> { ids.iter().copied().collect() }

    #[test]
    fn reads_common_type_v29() {
        let file = file_v29(&[(10, "Half-Life", "Game"), (431960, "Wallpaper Engine", "Application"), (1007, "Steamworks SDK", "Tool")]);
        let (version, found) = read_from(Cursor::new(file), &wanted(&[10, 431960, 1007])).unwrap();
        assert_eq!(version, 29);
        assert_eq!(found.get(&10).map(String::as_str), Some("game"));
        assert_eq!(found.get(&431960).map(String::as_str), Some("application"));
        assert_eq!(found.get(&1007).map(String::as_str), Some("tool"));
    }

    #[test]
    fn reads_common_type_v28_and_skips_unasked() {
        let file = file_v28(&[(10, "Half-Life", "Game"), (20, "Team Fortress Classic", "Game"), (1007, "SDK", "Tool")]);
        let (version, found) = read_from(Cursor::new(file), &wanted(&[1007])).unwrap();
        assert_eq!(version, 28);
        assert_eq!(found.len(), 1);
        assert_eq!(found.get(&1007).map(String::as_str), Some("tool"));
    }

    #[test]
    fn unknown_format_is_refused() {
        let mut file = file_v28(&[(10, "Half-Life", "Game")]);
        file[0] = 0x99;
        assert!(read_from(Cursor::new(file), &wanted(&[10])).is_err());
    }

    #[test]
    fn a_cut_entry_reads_nothing() {
        let file = file_v28(&[(10, "Half-Life", "Game")]);
        let cut = &file[..file.len() - 30];
        let found = read_from(Cursor::new(cut.to_vec()), &wanted(&[10]));
        assert!(found.map(|(_, f)| f.is_empty()).unwrap_or(true));
    }

    #[test]
    fn tool_types() {
        for kind in ["Tool", "application", "Config", "DLC", "Music", "Video"] { assert!(is_tool_type(kind), "{kind}"); }
        for kind in ["Game", "game", "Demo", "Beta", "Mod", ""] { assert!(!is_tool_type(kind), "{kind}"); }
    }
}
