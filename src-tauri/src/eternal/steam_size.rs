//! Core 3.1.0 (L1): a Steam game's size before it downloads.
//!
//! On the 3.0.0 tour the size showed only once a download had started: Core knew it from an installed game's record
//! (SizeOnDisk) or Steam's download figures, and an owned game that isn't installed has neither. Now the size comes
//! from Steam's own local app info cache (`appcache\appinfo.vdf`, read by steam_types.rs): the Windows depots of the
//! game, each one's current public size (its `maxsize` when Steam lists no size), leaving out DLC depots, other systems,
//! other languages and shared redistributables. When the cache doesn't hold the game, Steam's public app info
//! (api.steamcmd.net, which Aster already asks for build numbers; only the app id is sent) answers the same way.
//! The page shows it as "about 2.5 GB" on focus and in the Download sheet. One log line per game:
//! `[core:install] size for <id>: <bytes> (appinfo|steamcmd|none)`.

use serde::Serialize;
use serde_json::{Map, Value};
use std::collections::{HashMap, HashSet};
use std::sync::Mutex;
use std::time::Duration;

#[derive(Clone, Copy, Debug, PartialEq, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct SizeBefore {
    pub bytes: u64,
    /// Core 3.3.0: what comes down for it, when Steam says (the install sheet).
    pub download: Option<u64>,
    /// "appinfo" (Steam's cache on this PC) or "steamcmd" (Steam's public app info).
    pub source: &'static str,
}

static KNOWN: Mutex<Option<HashMap<u32, Option<SizeBefore>>>> = Mutex::new(None);

/// A number Steam writes as text or as a number.
fn number(value: Option<&Value>) -> Option<u64> {
    let value = value?;
    value.as_u64().or_else(|| value.as_str().and_then(|text| text.trim().parse().ok()))
}

fn text(value: Option<&Value>) -> &str { value.and_then(Value::as_str).unwrap_or_default() }

/// The bytes a Windows install takes, from an app's `depots` (the same shape in appinfo.vdf and Steam's public info).
pub fn windows_size(depots: &Value) -> Option<u64> { sum(depots, |depot| number(depot.pointer("/manifests/public/size")).or_else(|| number(depot.get("maxsize")))) }

/// Core 3.3.0: the bytes that come down for it (packed), only when Steam says so for a whole Windows install.
pub fn windows_download(depots: &Value) -> Option<u64> {
    let known = std::cell::Cell::new(true);
    let total = sum(depots, |depot| {
        let packed = number(depot.pointer("/manifests/public/download"));
        if packed.is_none() && number(depot.pointer("/manifests/public/size")).or_else(|| number(depot.get("maxsize"))).unwrap_or(0) > 0 { known.set(false); }
        packed
    })?;
    known.get().then_some(total)
}

fn sum(depots: &Value, bytes: impl Fn(&Value) -> Option<u64>) -> Option<u64> {
    let depots = depots.as_object()?;
    let mut total = 0u64;
    for (key, depot) in depots {
        if key.parse::<u32>().is_err() || !depot.is_object() { continue; }
        // DLC, shared redistributables (another app's depot) and shared installs aren't this game's download.
        if depot.get("dlcappid").is_some() || depot.get("depotfromapp").is_some() || text(depot.get("sharedinstall")) == "1" { continue; }
        let config = depot.get("config");
        let os = text(config.and_then(|config| config.get("oslist"))).to_ascii_lowercase();
        if !os.is_empty() && !os.split(',').any(|entry| entry.trim() == "windows") { continue; }
        let language = text(config.and_then(|config| config.get("language"))).to_ascii_lowercase();
        if !language.is_empty() && language != "english" { continue; }
        if text(config.and_then(|config| config.get("lowviolence"))) == "1" { continue; }
        total = total.saturating_add(bytes(depot).unwrap_or(0));
    }
    (total > 0).then_some(total)
}

/// One appinfo entry's binary key values as JSON (strings stay strings, numbers become numbers).
pub fn binary_kv(data: &[u8], strings: Option<&[String]>) -> Option<Value> {
    fn cstring(data: &[u8], at: usize) -> Option<(String, usize)> {
        let rest = data.get(at..)?;
        let end = rest.iter().position(|byte| *byte == 0)?;
        Some((String::from_utf8_lossy(&rest[..end]).into_owned(), at + end + 1))
    }
    let mut stack: Vec<(String, Map<String, Value>)> = vec![(String::new(), Map::new())];
    let mut at = 0;
    while at < data.len() {
        let kind = data[at];
        at += 1;
        if kind == 0x08 || kind == 0x0B {
            if stack.len() == 1 { break; }
            let (key, map) = stack.pop()?;
            stack.last_mut()?.1.insert(key, Value::Object(map));
            continue;
        }
        let key = match strings {
            Some(table) => {
                let index = u32::from_le_bytes(data.get(at..at + 4)?.try_into().ok()?) as usize;
                at += 4;
                table.get(index)?.clone()
            }
            None => { let (key, next) = cstring(data, at)?; at = next; key }
        };
        let value = match kind {
            0x00 => {
                if stack.len() > 32 { return None; }
                stack.push((key, Map::new()));
                continue;
            }
            0x01 => { let (text, next) = cstring(data, at)?; at = next; Value::String(text) }
            0x02 | 0x04 | 0x06 => { let v = u32::from_le_bytes(data.get(at..at + 4)?.try_into().ok()?); at += 4; Value::from(v) }
            0x03 => { at += 4; Value::Null }
            0x07 | 0x0A => { let v = u64::from_le_bytes(data.get(at..at + 8)?.try_into().ok()?); at += 8; Value::from(v) }
            0x05 => {
                loop { let unit = data.get(at..at + 2)?; at += 2; if unit == [0, 0] { break; } }
                Value::Null
            }
            _ => return None,
        };
        stack.last_mut()?.1.insert(key, value);
    }
    while stack.len() > 1 {
        let (key, map) = stack.pop()?;
        stack.last_mut()?.1.insert(key, Value::Object(map));
    }
    Some(Value::Object(stack.pop()?.1))
}

/// Core 3.3.0: one game's whole entry in Steam's app info cache (also asked for its agreements, install_places.rs).
pub(super) fn entry(appid: u32) -> Option<Value> {
    let path = super::steam_types::appinfo_path()?;
    let file = std::fs::File::open(path).ok()?;
    let wanted: HashSet<u32> = [appid].into_iter().collect();
    let (_, strings, blocks) = super::steam_types::read_blocks(std::io::BufReader::with_capacity(256 * 1024, file), &wanted).ok()?;
    binary_kv(blocks.get(&appid)?, strings.as_deref())
}

fn from_appinfo(appid: u32) -> Option<(u64, Option<u64>)> {
    let entry = entry(appid)?;
    let depots = entry.pointer("/appinfo/depots")?;
    Some((windows_size(depots)?, windows_download(depots)))
}

async fn from_steamcmd(appid: u32) -> Option<(u64, Option<u64>)> {
    let http = reqwest::Client::builder().user_agent("Core (Eternal game shell)").timeout(Duration::from_secs(15)).build().ok()?;
    let response = http.get(format!("https://api.steamcmd.net/v1/info/{appid}")).send().await.ok()?.error_for_status().ok()?;
    if response.content_length().is_some_and(|size| size > 4 * 1024 * 1024) { return None; }
    let body: Value = response.json().await.ok()?;
    if body["status"].as_str() != Some("success") { return None; }
    let depots = &body["data"][appid.to_string()]["depots"];
    Some((windows_size(depots)?, windows_download(depots)))
}

/// The size before download, from this PC's Steam first, then Steam's public info. Kept for the run.
pub async fn size_before(appid: u32) -> Option<SizeBefore> {
    if appid == 0 { return None; }
    if let Some(known) = KNOWN.lock().ok().and_then(|known| known.as_ref().and_then(|map| map.get(&appid).copied())) { return known; }
    let local = tauri::async_runtime::spawn_blocking(move || from_appinfo(appid)).await.ok().flatten();
    let found = match local {
        Some((bytes, download)) => Some(SizeBefore { bytes, download, source: "appinfo" }),
        None => from_steamcmd(appid).await.map(|(bytes, download)| SizeBefore { bytes, download, source: "steamcmd" }),
    };
    crate::log::info(&format!("[core:install] size for {appid}: {} ({})",
        found.map_or(0, |size| size.bytes), found.map_or("none", |size| size.source)));
    if let Ok(mut known) = KNOWN.lock() { known.get_or_insert_with(HashMap::new).insert(appid, found); }
    found
}

#[tauri::command]
pub async fn steam_size_before(appid: u32) -> Option<SizeBefore> {
    size_before(appid).await
}

/// Core 3.3.0: many games' sizes in one reading of Steam's cache on this PC (nothing is asked online), to offer a small one
/// for the direct downloads' trial. Games the cache doesn't size are left out.
#[tauri::command]
pub async fn steam_sizes_known(appids: Vec<u32>) -> HashMap<u32, u64> {
    tauri::async_runtime::spawn_blocking(move || {
        let wanted: HashSet<u32> = appids.into_iter().filter(|appid| *appid > 0).take(5000).collect();
        let Some(file) = super::steam_types::appinfo_path().and_then(|path| std::fs::File::open(path).ok()) else { return HashMap::new() };
        let Ok((_, strings, blocks)) = super::steam_types::read_blocks(std::io::BufReader::with_capacity(256 * 1024, file), &wanted) else { return HashMap::new() };
        blocks.iter().filter_map(|(appid, block)| Some((*appid, windows_size(binary_kv(block, strings.as_deref())?.pointer("/appinfo/depots")?)?))).collect()
    }).await.unwrap_or_default()
}

#[cfg(test)]
mod tests {
    use super::*;
    use serde_json::json;

    #[test]
    fn windows_depots_only() {
        let depots = json!({
            "228988": { "config": { "oslist": "windows" }, "depotfromapp": "228980", "manifests": { "public": { "size": "100" } } },
            "960091": { "config": { "oslist": "windows" }, "manifests": { "public": { "gid": "1", "size": "2477851920", "download": "900" } } },
            "960092": { "config": { "oslist": "macos" }, "manifests": { "public": { "size": "999" } } },
            "960093": { "config": { "oslist": "windows", "language": "german" }, "maxsize": "50" },
            "960094": { "dlcappid": "1", "maxsize": "70" },
            "960095": { "maxsize": "1000" },
            "branches": { "public": { "buildid": "1" } }
        });
        assert_eq!(windows_size(&depots), Some(2_477_852_920));
        assert_eq!(windows_size(&json!({ "branches": {} })), None);
        // Core 3.3.0: the packed size only when every depot says it.
        assert_eq!(windows_download(&depots), None);
        assert_eq!(windows_download(&json!({ "1": { "manifests": { "public": { "size": "5", "download": "3" } } } })), Some(3));
        assert_eq!(windows_size(&json!({ "1": { "manifests": { "public": { "size": 5 } } } })), Some(5));
    }

    #[test]
    fn reads_binary_key_values() {
        // appinfo { depots { 10 { maxsize "42" config { oslist "windows" } } } } with plain keys (v28).
        let mut data = Vec::new();
        let key = |out: &mut Vec<u8>, k: &str| { out.extend(k.as_bytes()); out.push(0); };
        data.push(0x00); key(&mut data, "appinfo");
        data.push(0x02); key(&mut data, "appid"); data.extend(7u32.to_le_bytes());
        data.push(0x00); key(&mut data, "depots");
        data.push(0x00); key(&mut data, "10");
        data.push(0x01); key(&mut data, "maxsize"); data.extend(b"42\0");
        data.push(0x00); key(&mut data, "config");
        data.push(0x01); key(&mut data, "oslist"); data.extend(b"windows\0");
        data.extend([0x08, 0x08, 0x08, 0x08, 0x08]);
        let value = binary_kv(&data, None).unwrap();
        assert_eq!(value.pointer("/appinfo/appid"), Some(&json!(7)));
        assert_eq!(windows_size(value.pointer("/appinfo/depots").unwrap()), Some(42));
        // Cut short: nothing, not a wrong answer.
        assert!(binary_kv(&data[..12], None).is_none_or(|v| v.pointer("/appinfo/depots").is_none()));
    }
}
