//! Core 3.0.0 (Mark III plan, "Pictures of the ones you own", boards M3Set, M3Art and M3Backs): his own controller pictures
//! in Core Control and Settings › Controllers.
//!
//! The pictures never go into Core's code, its repository or its download (both are public, and the designs belong to their
//! makers). He picks ONE packed file once, in Settings › Controllers, and Core keeps it on this PC:
//! `%LOCALAPPDATA%\Core\Control\pictures.zip` (the previous one beside it as `pictures.zip.prev`), unpacked next to it into
//! `pictures\` for the page to show. Core's settings backup keeps the packed file (`backup.rs`), so a restore brings them
//! back. Anyone else sees Core's plain drawings.
//!
//! The packed file (made by `scripts/pack-controller-pictures.py` from the signed-off set): a zip with
//! - `pack.json`: `{ "format": "core-controller-pictures", "version": 1, "made": "<date>", "info": { <info.json> } }`, where
//!   `info` holds each picture's size (`w`, `h`) and where each button sits on it (`parts`: name → [x, y] in its pixels),
//! - one PNG per picture, named after its key in `info` (`ds.png`, `xbb.png`, …). Core 3.1.0: his guitar's are `gtr` (front),
//!   `gtrb` (back) and `gtre` (the lower edge), with spots such as `fret-green` … `fret-orange`, `strum`, `whammy` (photoModel.ts).
//!
//! Every name and file is checked before anything is kept: only short lower-case names, only real PNGs, sizes within reason,
//! and nothing outside the pack's own folder.

use serde::Serialize;
use serde_json::Value;
use std::collections::BTreeMap;
use std::io::Read;
use std::path::{Path, PathBuf};
use tauri::{AppHandle, Manager};

pub const FORMAT: &str = "core-controller-pictures";
const PACK: &str = "pictures.zip";
const FOLDER: &str = "pictures";
const MAX_PICTURE: u64 = 12 * 1024 * 1024;
const MAX_TOTAL: u64 = 96 * 1024 * 1024;
const MAX_PICTURES: usize = 64;

/// One picture as the page gets it: its file on this PC, its size and the measured button spots.
#[derive(Serialize, Clone, Debug, PartialEq)]
#[serde(rename_all = "camelCase")]
pub struct Picture { pub name: String, pub path: String, pub w: f64, pub h: f64, pub parts: BTreeMap<String, [f64; 2]> }

#[derive(Serialize, Clone, Debug, Default)]
#[serde(rename_all = "camelCase")]
pub struct State {
    /// A pack is kept on this PC.
    pub installed: bool,
    pub made: Option<String>,
    pub pictures: Vec<Picture>,
    /// Why the kept pack couldn't be read (shown once on the Settings row).
    pub problem: Option<String>,
}

fn root() -> Option<PathBuf> { super::control::store::root() }

fn valid_name(name: &str) -> bool { !name.is_empty() && name.len() <= 16 && name.chars().all(|c| c.is_ascii_lowercase() || c.is_ascii_digit()) }

fn number(value: &Value) -> Option<f64> { value.as_f64().filter(|n| n.is_finite() && *n >= 0.0 && *n < 100_000.0) }

/// What a pack's `pack.json` says, checked: name → (w, h, parts). Pure, tested below.
pub fn read_manifest(text: &str) -> Result<(Option<String>, BTreeMap<String, (f64, f64, BTreeMap<String, [f64; 2]>)>), String> {
    let value: Value = serde_json::from_str(text).map_err(|_| "This file isn't a Core controller pictures pack".to_string())?;
    if value.get("format").and_then(Value::as_str) != Some(FORMAT) { return Err("This file isn't a Core controller pictures pack".into()); }
    if value.get("version").and_then(Value::as_u64).is_none_or(|version| version > 1) { return Err("This pack is from a newer Core".into()); }
    let made = value.get("made").and_then(Value::as_str).map(|made| made.chars().filter(|c| !c.is_control()).take(40).collect());
    let info = value.get("info").and_then(Value::as_object).ok_or("The pack lists no pictures")?;
    let mut out = BTreeMap::new();
    for (name, picture) in info {
        if !valid_name(name) || out.len() >= MAX_PICTURES { continue; }
        let (Some(w), Some(h)) = (picture.get("w").and_then(number), picture.get("h").and_then(number)) else { continue };
        if w < 1.0 || h < 1.0 { continue; }
        let mut parts = BTreeMap::new();
        for (part, spot) in picture.get("parts").and_then(Value::as_object).into_iter().flatten() {
            if part.len() > 32 || !part.chars().all(|c| c.is_ascii_alphanumeric() || c == '-') { continue; }
            let Some([x, y]) = spot.as_array().filter(|xy| xy.len() == 2).map(|xy| [number(&xy[0]), number(&xy[1])]) else { continue };
            if let (Some(x), Some(y)) = (x, y) { if x <= w && y <= h { parts.insert(part.clone(), [x, y]); } }
        }
        out.insert(name.clone(), (w, h, parts));
    }
    if out.is_empty() { return Err("The pack lists no pictures".into()); }
    Ok((made, out))
}

fn is_png(bytes: &[u8]) -> bool { bytes.starts_with(&[0x89, b'P', b'N', b'G', 0x0d, 0x0a, 0x1a, 0x0a]) }

/// Reads and checks a whole pack: the manifest and every picture's bytes. Nothing is written.
fn open_pack(path: &Path) -> Result<(Option<String>, Vec<(String, f64, f64, BTreeMap<String, [f64; 2]>, Vec<u8>)>), String> {
    let file = std::fs::File::open(path).map_err(|_| "Couldn't open that file".to_string())?;
    let mut zip = zip::ZipArchive::new(file).map_err(|_| "This file isn't a Core controller pictures pack".to_string())?;
    let manifest = {
        let mut entry = zip.by_name("pack.json").map_err(|_| "This file isn't a Core controller pictures pack".to_string())?;
        let mut text = String::new();
        entry.by_ref().take(1024 * 1024).read_to_string(&mut text).map_err(|_| "The pack's list can't be read".to_string())?;
        text
    };
    let (made, info) = read_manifest(&manifest)?;
    let mut total = 0u64;
    let mut pictures = Vec::new();
    for (name, (w, h, parts)) in info {
        let Ok(mut entry) = zip.by_name(&format!("{name}.png")) else { continue };
        if entry.size() > MAX_PICTURE { return Err(format!("{name}.png is too big for a controller picture")); }
        let mut bytes = Vec::with_capacity(entry.size() as usize);
        entry.by_ref().take(MAX_PICTURE + 1).read_to_end(&mut bytes).map_err(|_| format!("{name}.png can't be read"))?;
        if bytes.len() as u64 > MAX_PICTURE || !is_png(&bytes) { return Err(format!("{name}.png isn't a picture Core can use")); }
        total += bytes.len() as u64;
        if total > MAX_TOTAL { return Err("The pack is too big".into()); }
        pictures.push((name, w, h, parts, bytes));
    }
    if pictures.is_empty() { return Err("The pack has no pictures in it".into()); }
    Ok((made, pictures))
}

/// Unpacks a checked pack into `pictures\` (a fresh folder swapped in, so a half-written set never shows).
fn unpack(root: &Path, pictures: &[(String, f64, f64, BTreeMap<String, [f64; 2]>, Vec<u8>)]) -> Result<(), String> {
    // Core 3.4.0: one at a time, since every unpack shares the same .new and .old folders.
    static ONE_AT_A_TIME: std::sync::Mutex<()> = std::sync::Mutex::new(());
    let _one = ONE_AT_A_TIME.lock().unwrap_or_else(|e| e.into_inner());
    let fresh = root.join(format!("{FOLDER}.new"));
    let _ = std::fs::remove_dir_all(&fresh); // only ever Core's own half-made copy
    std::fs::create_dir_all(&fresh).map_err(|error| error.to_string())?;
    for (name, .., bytes) in pictures { std::fs::write(fresh.join(format!("{name}.png")), bytes).map_err(|error| error.to_string())?; }
    let target = root.join(FOLDER);
    let old = root.join(format!("{FOLDER}.old"));
    let _ = std::fs::remove_dir_all(&old); // Core's own unpacked copy of an older pack (the pack itself is kept as .prev)
    if target.exists() { std::fs::rename(&target, &old).map_err(|error| error.to_string())?; }
    std::fs::rename(&fresh, &target).map_err(|error| error.to_string())?;
    let _ = std::fs::remove_dir_all(&old);
    Ok(())
}

/// Keeps a pack (checked first): the file itself, its previous copy, and the unpacked pictures.
pub fn install(from: &Path) -> Result<usize, String> {
    let (_, pictures) = open_pack(from)?;
    let root = root().ok_or("No place to keep the pictures")?;
    std::fs::create_dir_all(&root).map_err(|error| error.to_string())?;
    let pack = root.join(PACK);
    if pack.exists() && pack != from { let _ = std::fs::copy(&pack, root.join(format!("{PACK}.prev"))); }
    if pack != from {
        let temp = root.join(format!("{PACK}.tmp"));
        std::fs::copy(from, &temp).map_err(|error| error.to_string())?;
        std::fs::rename(&temp, &pack).map_err(|error| error.to_string())?;
    }
    unpack(&root, &pictures)?;
    crate::log::info(&format!("[core:pads] controller pictures kept: {} pictures", pictures.len()));
    Ok(pictures.len())
}

/// What the page shows: the kept pictures, each file allowed for the page to load.
pub fn state(app: &AppHandle) -> State {
    let Some(root) = root() else { return State::default() };
    let pack = root.join(PACK);
    if !pack.is_file() { return State::default(); }
    // Core 3.4.0: with the names the pack really holds, so a listed picture the pack lacks doesn't unpack it all
    // again on every read.
    let mut in_pack = std::collections::HashSet::new();
    let manifest = (|| -> Option<String> {
        let mut zip = zip::ZipArchive::new(std::fs::File::open(&pack).ok()?).ok()?;
        in_pack = zip.file_names().filter_map(|name| name.ok().map(|name| name.to_string())).collect();
        let mut entry = zip.by_name("pack.json").ok()?;
        let mut text = String::new();
        entry.by_ref().take(1024 * 1024).read_to_string(&mut text).ok()?;
        Some(text)
    })();
    let parsed = manifest.ok_or_else(|| "The kept pictures can't be read: pick the file again".to_string()).and_then(|text| read_manifest(&text));
    let (made, info) = match parsed {
        Ok(found) => found,
        Err(problem) => return State { installed: true, problem: Some(problem), ..State::default() },
    };
    let folder = root.join(FOLDER);
    // Unpacked copy missing (a restore that brought only the pack): unpack again.
    if info.keys().any(|name| in_pack.contains(&format!("{name}.png")) && !folder.join(format!("{name}.png")).is_file()) {
        if let Err(problem) = open_pack(&pack).and_then(|(_, pictures)| unpack(&root, &pictures)) {
            crate::log::warn(&format!("[core:pads] controller pictures couldn't be unpacked: {problem}"));
            return State { installed: true, made, problem: Some(problem), ..State::default() };
        }
    }
    let scope = app.asset_protocol_scope();
    let pictures = info.into_iter().filter_map(|(name, (w, h, parts))| {
        let file = folder.join(format!("{name}.png"));
        (file.is_file() && scope.allow_file(&file).is_ok()).then(|| Picture { name, path: file.to_string_lossy().into_owned(), w, h, parts })
    }).collect();
    State { installed: true, made, pictures, problem: None }
}

#[tauri::command]
pub async fn pad_pictures_state(app: AppHandle) -> State {
    tauri::async_runtime::spawn_blocking(move || state(&app)).await.unwrap_or_default()
}

/// Settings › Controllers › Controller pictures: he picks the packed file once (Windows' own file picker).
#[tauri::command]
pub async fn pad_pictures_pick(app: AppHandle) -> Result<Option<State>, String> {
    use tauri_plugin_dialog::DialogExt;
    let picker = app.clone();
    let chosen = tauri::async_runtime::spawn_blocking(move || picker.dialog().file()
        .set_title("Your controller pictures")
        .add_filter("Core controller pictures", &["zip"])
        .blocking_pick_file()).await.map_err(|error| error.to_string())?;
    let Some(chosen) = chosen else { return Ok(None) };
    let path = chosen.into_path().map_err(|_| "Core can't open that file".to_string())?;
    let shown = app.clone();
    tauri::async_runtime::spawn_blocking(move || {
        install(&path).map_err(|problem| {
            crate::log::warn(&format!("[core:pads] controller pictures refused: {problem}"));
            problem
        })?;
        Ok(Some(state(&shown)))
    }).await.map_err(|error| error.to_string())?
}

/// Core's settings backup keeps the packed file beside the profiles (`control-pictures.zip`).
pub fn copy_into(point: &Path) {
    if let Some(pack) = root().map(|root| root.join(PACK)).filter(|pack| pack.is_file()) {
        if std::fs::copy(&pack, point.join("control-pictures.zip")).is_err() {
            crate::log::warn("[core:pads] backup: the controller pictures weren't copied");
        }
    }
}

/// A settings restore brings the pictures back when this PC has none.
pub fn restore_from(point: &Path) {
    let kept = point.join("control-pictures.zip");
    if !kept.is_file() || root().is_some_and(|root| root.join(PACK).is_file()) { return; }
    match install(&kept) {
        Ok(count) => crate::log::info(&format!("[core:pads] controller pictures back from the restore point ({count})")),
        Err(problem) => crate::log::warn(&format!("[core:pads] controller pictures in the restore point couldn't be used: {problem}")),
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn a_pack_lists_only_what_is_safe() {
        let text = serde_json::json!({
            "format": FORMAT, "version": 1, "made": "2026-12-23",
            "info": {
                "ds": { "w": 1264, "h": 913, "native": 1536, "parts": { "btn-cross": [1062.4, 358.1], "far": [9999, 1], "bad name!": [1, 1], "short": [1] } },
                "xbb": { "w": 1528, "h": 1024, "parts": {} },
                "../evil": { "w": 10, "h": 10, "parts": {} },
                "nosize": { "parts": {} }
            }
        }).to_string();
        let (made, info) = read_manifest(&text).expect("reads");
        assert_eq!(made.as_deref(), Some("2026-12-23"));
        assert_eq!(info.keys().cloned().collect::<Vec<_>>(), vec!["ds".to_string(), "xbb".to_string()]);
        let (w, h, parts) = &info["ds"];
        assert_eq!((*w, *h), (1264.0, 913.0));
        assert_eq!(parts.len(), 1);
        assert_eq!(parts["btn-cross"], [1062.4, 358.1]);
    }

    #[test]
    fn a_guitar_entry_is_kept() {
        // Core 3.1.0: his CRKD Gibson guitar's pictures (front, back, lower edge), long and wide, with its frets and whammy.
        let text = serde_json::json!({
            "format": FORMAT, "version": 1,
            "info": {
                "gtr": { "w": 3600, "h": 1340, "parts": { "fret-green": [2900, 520], "fret-orange": [2480, 540], "strum": [1310, 640], "whammy": [700, 1010] } },
                "gtrb": { "w": 3600, "h": 1340, "parts": { "dpad": [3300, 600] } },
                "gtre": { "w": 3000, "h": 700, "parts": { "slider": [1500, 350], "btn-view": [1200, 340] } }
            }
        }).to_string();
        let (_, info) = read_manifest(&text).expect("reads");
        assert_eq!(info.keys().cloned().collect::<Vec<_>>(), vec!["gtr".to_string(), "gtrb".to_string(), "gtre".to_string()]);
        assert_eq!(info["gtr"].2.len(), 4);
        assert_eq!(info["gtr"].2["whammy"], [700.0, 1010.0]);
        assert_eq!(info["gtre"].2["slider"], [1500.0, 350.0]);
    }

    #[test]
    fn anything_else_is_refused() {
        assert!(read_manifest("not json").is_err());
        assert!(read_manifest(&serde_json::json!({ "format": "other", "version": 1, "info": {} }).to_string()).is_err());
        assert!(read_manifest(&serde_json::json!({ "format": FORMAT, "version": 2, "info": { "ds": { "w": 1, "h": 1 } } }).to_string()).is_err());
        assert!(read_manifest(&serde_json::json!({ "format": FORMAT, "version": 1, "info": {} }).to_string()).is_err());
        assert!(is_png(&[0x89, b'P', b'N', b'G', 0x0d, 0x0a, 0x1a, 0x0a, 0]));
        assert!(!is_png(b"GIF89a"));
        assert!(valid_name("xbb") && valid_name("n64t") && !valid_name("Xb") && !valid_name("a/b") && !valid_name(""));
    }

    #[test]
    fn a_pack_round_trips_through_a_zip() {
        let dir = std::env::temp_dir().join(format!("core-pictures-test-{}", std::process::id()));
        std::fs::create_dir_all(&dir).unwrap();
        let path = dir.join("pack.zip");
        {
            let mut zip = zip::ZipWriter::new(std::fs::File::create(&path).unwrap());
            let options = zip::write::SimpleFileOptions::default().compression_method(zip::CompressionMethod::Stored);
            zip.start_file("pack.json", options).unwrap();
            std::io::Write::write_all(&mut zip, serde_json::json!({ "format": FORMAT, "version": 1, "info": { "gc": { "w": 2, "h": 2, "parts": { "btn-a": [1, 1] } } } }).to_string().as_bytes()).unwrap();
            zip.start_file("gc.png", options).unwrap();
            std::io::Write::write_all(&mut zip, &[0x89, b'P', b'N', b'G', 0x0d, 0x0a, 0x1a, 0x0a, 1, 2, 3]).unwrap();
            zip.finish().unwrap();
        }
        let (_, pictures) = open_pack(&path).expect("opens");
        assert_eq!(pictures.len(), 1);
        assert_eq!(pictures[0].0, "gc");
        let _ = std::fs::remove_dir_all(&dir);
    }
}
