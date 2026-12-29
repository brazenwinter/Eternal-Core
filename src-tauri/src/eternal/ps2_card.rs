//! Core 3.1.0 (emulation item 18): a PS2 memory card that never fills up. PCSX2's folder memory card keeps each save as
//! a folder of plain files and, with its "automatically manage saves" option (on by default), shows a game only its own
//! saves, so the card never runs out of room. ARMSX2 on the Thor uses the same layout, which makes syncing easier later.
//!
//! Core copies his current card into a new folder card (converted: every save folder and file, read from the card's own
//! file system) and points PCSX2's slot at it. The original card file is never touched, and Settings › Emulation can point
//! the slot back to it in one press. Logged as `[core:ps2-card]`, never the save contents.
//!
//! The card format: Sony's PS2 memory card file system (superblock, indirect FAT, 512-byte directory entries, 1 KB
//! clusters; 528-byte pages when the file keeps the ECC bytes). The folder format: PCSX2's FolderMemoryCard
//! (pcsx2/SIO/Memcard/MemoryCardFolder.cpp): `_pcsx2_superblock` (the card's first 8 KB, no ECC) at the root, a host
//! folder per save folder, a host file per file, `_pcsx2_index` (YAML: order and times) in each folder, and for an entry
//! whose name had to change or whose mode or attributes aren't the defaults, its raw 512-byte entry in `_pcsx2_meta`.

use serde::{Deserialize, Serialize};
use std::path::{Path, PathBuf};

const MAGIC: &[u8] = b"Sony PS2 Memory Card Format ";
const PAGE: usize = 512;
const PAGE_RAW: usize = 528;
const SUPERBLOCK: usize = 8192;
const MODE_USED: u32 = 0x8000;
const MODE_DIR: u32 = 0x0020;
const MODE_FILE: u32 = 0x0010;
/// PCSX2's MemoryCardFileEntry::DefaultDirMode / DefaultFileMode (read, write, execute, 0x400, used; files add 0x80).
const DEFAULT_DIR_MODE: u32 = 0x8427;
const DEFAULT_FILE_MODE: u32 = 0x8497;
const LAST_CLUSTER: u32 = 0x7FFF_FFFF;

fn log(line: &str) { crate::log::info(&format!("[core:ps2-card] {line}")); }

fn u16_at(data: &[u8], at: usize) -> Option<u16> { Some(u16::from_le_bytes(data.get(at..at + 2)?.try_into().ok()?)) }
fn u32_at(data: &[u8], at: usize) -> Option<u32> { Some(u32::from_le_bytes(data.get(at..at + 4)?.try_into().ok()?)) }

/// A card's bytes with the ECC taken out, read through its own file system.
pub struct Card { data: Vec<u8>, cluster: usize, alloc_offset: u32, root: u32, ifc: Vec<u32> }

#[derive(Clone, Debug)]
pub struct Entry { pub mode: u32, pub length: u32, pub cluster: u32, pub attr: u32, pub name: String, pub raw: Vec<u8> }

impl Entry {
    fn parse(raw: &[u8]) -> Option<Entry> {
        let name_bytes = raw.get(0x40..0x60)?;
        let end = name_bytes.iter().position(|byte| *byte == 0).unwrap_or(name_bytes.len());
        Some(Entry {
            mode: u32_at(raw, 0)?, length: u32_at(raw, 4)?, cluster: u32_at(raw, 0x10)?, attr: u32_at(raw, 0x20)?,
            name: String::from_utf8_lossy(&name_bytes[..end]).into_owned(), raw: raw.get(..512)?.to_vec(),
        })
    }
    fn used(&self) -> bool { self.mode & MODE_USED != 0 }
    fn dir(&self) -> bool { self.mode & MODE_DIR != 0 }
    fn file(&self) -> bool { self.mode & MODE_FILE != 0 }
    /// Unix seconds of a card time (8 bytes: unused, second, minute, hour, day, month, year), as PCSX2's ToTime reads it.
    fn time(&self, at: usize) -> i64 {
        let raw = &self.raw[at..at + 8];
        let year = i64::from(u16::from_le_bytes([raw[6], raw[7]]));
        let (month, day) = (i64::from(raw[5]).clamp(1, 12), i64::from(raw[4]).clamp(1, 31));
        let days = {
            let y = if month <= 2 { year - 1 } else { year };
            let era = y.div_euclid(400);
            let yoe = y - era * 400;
            let doy = (153 * (if month > 2 { month - 3 } else { month + 9 }) + 2) / 5 + day - 1;
            era * 146_097 + yoe * 365 + yoe / 4 - yoe / 100 + doy - 719_468
        };
        days * 86_400 + i64::from(raw[3]) * 3600 + i64::from(raw[2]) * 60 + i64::from(raw[1])
    }
}

impl Card {
    /// Reads a card file: 8 MB (or larger) PCSX2 cards, with or without ECC.
    pub fn open(bytes: &[u8]) -> Result<Card, String> {
        if !bytes.starts_with(MAGIC) { return Err("this isn't a PS2 memory card file".into()); }
        // With ECC a card is a power of two of 528-byte pages (8 MB: 16384 pages); without, a power of two of 512.
        let pages = |size: usize| (bytes.len() % size == 0 && (bytes.len() / size).is_power_of_two()).then_some(bytes.len() / size);
        let data: Vec<u8> = if pages(PAGE_RAW).is_some() {
            bytes.chunks(PAGE_RAW).flat_map(|page| page[..PAGE].to_vec()).collect()
        } else if pages(PAGE).is_some() {
            bytes.to_vec()
        } else {
            return Err("the card file has an unusual size".into());
        };
        let page_len = usize::from(u16_at(&data, 0x28).ok_or("no superblock")?);
        let per_cluster = usize::from(u16_at(&data, 0x2A).ok_or("no superblock")?);
        if page_len != PAGE || per_cluster == 0 || per_cluster > 16 { return Err("the card's layout isn't one PCSX2 makes".into()); }
        let ifc = (0..32).filter_map(|i| u32_at(&data, 0x50 + i * 4)).collect();
        Ok(Card { cluster: page_len * per_cluster, alloc_offset: u32_at(&data, 0x34).ok_or("no superblock")?,
            root: u32_at(&data, 0x3C).ok_or("no superblock")?, ifc, data })
    }

    fn cluster_bytes(&self, absolute: u32) -> Option<&[u8]> {
        let start = absolute as usize * self.cluster;
        self.data.get(start..start + self.cluster)
    }

    fn fat(&self, relative: u32) -> Option<u32> {
        let per = (self.cluster / 4) as u32;
        let indirect_index = relative / per;
        let fat_cluster_list = *self.ifc.get((indirect_index / per) as usize)?;
        let fat_cluster = u32_at(self.cluster_bytes(fat_cluster_list)?, ((indirect_index % per) * 4) as usize)?;
        u32_at(self.cluster_bytes(fat_cluster)?, ((relative % per) * 4) as usize)
    }

    /// The clusters of a chain (relative numbers), in order. Stops at a broken or looping chain.
    fn chain(&self, start: u32) -> Result<Vec<u32>, String> {
        let mut out = vec![start];
        let mut at = start;
        let limit = self.data.len() / self.cluster;
        loop {
            let entry = self.fat(at).ok_or("the card's allocation table is cut short")?;
            if entry & 0x8000_0000 == 0 { return Err("the card's allocation table points at a free cluster".into()); }
            let next = entry & LAST_CLUSTER;
            if next == LAST_CLUSTER { return Ok(out); }
            if out.len() > limit || out.contains(&next) { return Err("the card's allocation table loops".into()); }
            out.push(next);
            at = next;
        }
    }

    fn read_chain(&self, start: u32, length: usize) -> Result<Vec<u8>, String> {
        // Core 3.4.0: an empty file has no cluster (its start is usually 0xFFFFFFFF); following it would stop
        // the whole card's conversion.
        if length == 0 { return Ok(Vec::new()); }
        let mut out = Vec::with_capacity(length);
        for cluster in self.chain(start)? {
            out.extend_from_slice(self.cluster_bytes(self.alloc_offset + cluster).ok_or("a cluster lies past the card's end")?);
            if out.len() >= length { break; }
        }
        if out.len() < length { return Err("a file is longer than its clusters".into()); }
        out.truncate(length);
        Ok(out)
    }

    /// The entries of a folder (its "." and ".." left out), starting at its first cluster.
    fn entries(&self, start: u32) -> Result<Vec<Entry>, String> {
        let first = self.read_chain(start, 512)?;
        let count = Entry::parse(&first).ok_or("a folder entry can't be read")?.length as usize;
        if count > 4096 { return Err("a folder lists too many entries".into()); }
        let bytes = self.read_chain(start, count * 512)?;
        Ok(bytes.chunks(512).skip(2).filter_map(Entry::parse).filter(Entry::used).collect())
    }

    pub fn superblock(&self) -> &[u8] { &self.data[..SUPERBLOCK.min(self.data.len())] }
}

/// A host name for a card name, as PCSX2's CleanMemcardFilename makes it (and the characters Windows refuses).
pub fn host_name(name: &str) -> String {
    let mut chars: Vec<char> = name.chars().map(|ch| if matches!(ch, '\\' | '%' | ':' | '|' | '"' | '<' | '>' | '/' | '*' | '?') || ch.is_control() { '_' } else { ch }).collect();
    for ch in chars.iter_mut().rev() {
        if *ch == ' ' || *ch == '.' { *ch = '_'; } else { break; }
    }
    if chars.is_empty() { "_".into() } else { chars.into_iter().collect() }
}

/// One file to write, relative to the folder card.
pub struct Out { pub path: PathBuf, pub bytes: Vec<u8> }

fn index(order: &[(String, &Entry)], own: &Entry) -> Vec<u8> {
    let mut text = format!("$ROOT:\n  timeCreated: {}\n  timeModified: {}\n", own.time(0x08), own.time(0x18));
    for (position, (host, entry)) in order.iter().enumerate() {
        let key = host.replace('\'', "''");
        text.push_str(&format!("'{key}':\n"));
        if entry.file() { text.push_str(&format!("  order: {}\n", position + 1)); }
        text.push_str(&format!("  timeCreated: {}\n  timeModified: {}\n", entry.time(0x08), entry.time(0x18)));
    }
    text.into_bytes()
}

fn standard(entry: &Entry, host: &str) -> bool {
    host == entry.name && entry.attr == 0 && entry.mode == if entry.dir() { DEFAULT_DIR_MODE } else { DEFAULT_FILE_MODE }
}

fn folder_out(card: &Card, dir: &Entry, base: &Path, out: &mut Vec<Out>, depth: usize) -> Result<(), String> {
    if depth > 4 { return Err("folders nest too deep".into()); }
    let children = card.entries(dir.cluster)?;
    let named: Vec<(String, &Entry)> = children.iter().map(|entry| (host_name(&entry.name), entry)).collect();
    for (host, entry) in &named {
        let path = base.join(host);
        if !standard(entry, host) {
            let meta = if entry.dir() { path.join("_pcsx2_meta_directory") } else { base.join("_pcsx2_meta").join(host) };
            out.push(Out { path: meta, bytes: entry.raw.clone() });
        }
        if entry.dir() { folder_out(card, entry, &path, out, depth + 1)?; }
        else if entry.file() { out.push(Out { path, bytes: card.read_chain(entry.cluster, entry.length as usize)? }); }
    }
    out.push(Out { path: base.join("_pcsx2_index"), bytes: index(&named, dir) });
    Ok(())
}

/// Every file of the folder card made from `card`: the superblock and each save folder.
/// A card file PCSX2 made but never formatted: all one byte (0xFF or 0x00). It holds no saves.
fn unformatted(bytes: &[u8]) -> bool {
    !bytes.is_empty() && !bytes.starts_with(MAGIC) && (bytes.iter().all(|byte| *byte == 0xFF) || bytes.iter().all(|byte| *byte == 0))
}

pub fn convert(card_bytes: &[u8]) -> Result<Vec<Out>, String> {
    let card = Card::open(card_bytes)?;
    let mut out = vec![Out { path: PathBuf::from("_pcsx2_superblock"), bytes: card.superblock().to_vec() }];
    for entry in card.entries(card.root)? {
        let host = host_name(&entry.name);
        if !entry.dir() { continue; } // PCSX2 skips files at the card's root
        let path = PathBuf::from(&host);
        if !standard(&entry, &host) { out.push(Out { path: path.join("_pcsx2_meta_directory"), bytes: entry.raw.clone() }); }
        folder_out(&card, &entry, &path, &mut out, 1)?;
    }
    Ok(out)
}

// ---- PCSX2's settings ----

#[derive(Serialize, Deserialize, Clone, Debug, Default, PartialEq)]
#[serde(rename_all = "camelCase", default)]
pub struct Switched { pub slot: u8, pub original: String, pub folder: String, pub at: i64, pub saves: usize,
    /// PCSX2 uses the folder card now (false once he went back to the card file; the entry stays as a record).
    pub active: bool }

#[derive(Serialize, Deserialize, Clone, Debug, Default, PartialEq)]
#[serde(rename_all = "camelCase", default)]
pub struct State {
    /// PCSX2 is set up on this PC.
    pub found: bool,
    pub switched: Vec<Switched>,
    /// A slot still on a card file Core can copy.
    pub can_switch: bool,
    pub line: String,
}

fn record_file() -> Option<PathBuf> { super::saves::memory::folder().map(|dir| dir.join("ps2-card.json")) }

fn record() -> Vec<Switched> {
    record_file().and_then(|path| std::fs::read(path).ok()).and_then(|bytes| serde_json::from_slice(&bytes).ok()).unwrap_or_default()
}

fn keep_record(list: &[Switched]) -> bool {
    let Some(path) = record_file() else { return false };
    let Some(parent) = path.parent() else { return false };
    // Never an emptied record over a full one (entries are marked inactive, not dropped).
    if list.is_empty() && !record().is_empty() { return false; }
    let Ok(bytes) = serde_json::to_vec_pretty(list) else { return false };
    let tmp = path.with_extension("json.tmp");
    std::fs::create_dir_all(parent).is_ok() && std::fs::write(&tmp, bytes).is_ok()
        && { if path.is_file() { let _ = std::fs::copy(&path, path.with_extension("json.prev")); } std::fs::rename(&tmp, &path).is_ok() }
}

/// PCSX2's data folder: beside the program when portable, else Documents\PCSX2.
fn data_root(program: &Path) -> Option<PathBuf> {
    let base = program.parent()?;
    if base.join("portable.ini").is_file() || base.join("portable.txt").is_file() { return Some(base.to_path_buf()); }
    // 3.2.0: the Documents folder PCSX2 really uses (Windows' known folder, which OneDrive may have moved, or
    // %USERPROFILE%\Documents), whichever holds its data.
    let documents = crate::eternal::core_folders::in_emulator_documents("PCSX2", "PCSX2")?;
    documents.is_dir().then_some(documents)
}

fn pcsx2_program(app: &tauri::AppHandle) -> Option<PathBuf> {
    use tauri::Manager;
    let state = app.state::<crate::store::AppState>();
    let user = state.user.lock().unwrap_or_else(|e| e.into_inner());
    crate::emulators::core_saves::emulators(&user.settings).into_iter().find(|(_, preset, _)| preset == "pcsx2")
        .map(|(_, _, executable)| PathBuf::from(crate::library::real_path(&executable)))
}

const CONFIG_ERROR: &str = "PCSX2's settings couldn't be changed";

fn memcards(root: &Path, config: &str) -> PathBuf {
    let named = crate::emulators::emulator_ini::optional_windows_value(config, "Folders", "MemoryCards").flatten().unwrap_or("memcards");
    let path = PathBuf::from(named);
    if path.is_absolute() { path } else { root.join(path) }
}

fn pcsx2_running() -> bool {
    let mut processes = sysinfo::System::new();
    processes.refresh_processes_specifics(sysinfo::ProcessesToUpdate::All, true, sysinfo::ProcessRefreshKind::nothing());
    processes.processes().values().any(|process| process.name().to_string_lossy().to_ascii_lowercase().starts_with("pcsx2"))
}

pub fn state(app: &tauri::AppHandle) -> State {
    let switched: Vec<Switched> = record().into_iter().filter(|entry| entry.active).collect();
    let Some(root) = pcsx2_program(app).and_then(|program| data_root(&program)) else {
        return State { found: false, switched, can_switch: false, line: "PCSX2 isn't set up".into() };
    };
    let config = std::fs::read_to_string(root.join("inis").join("PCSX2.ini")).unwrap_or_default();
    let folder = memcards(&root, &config);
    let can_switch = [1u8, 2].iter().any(|slot| {
        let name = crate::emulators::emulator_ini::optional_windows_value(&config, "MemoryCards", &format!("Slot{slot}_Filename")).flatten()
            .unwrap_or(if *slot == 1 { "Mcd001.ps2" } else { "Mcd002.ps2" });
        folder.join(name).is_file()
    });
    let line = if !switched.is_empty() { format!("{} saves on the folder card", switched.iter().map(|entry| entry.saves).sum::<usize>()) }
        else if can_switch { "On a card that can fill up".into() } else { "No card file to copy yet".into() };
    State { found: true, switched, can_switch, line }
}

fn set_slot(root: &Path, slot: u8, name: &str) -> Result<(), String> {
    let path = root.join("inis").join("PCSX2.ini");
    let original = std::fs::read_to_string(&path).map_err(|_| CONFIG_ERROR.to_owned())?;
    let mut next = original.clone();
    crate::emulators::emulator_ini::set_or_add_windows(&mut next, "MemoryCards", &format!("Slot{slot}_Filename"), name).ok_or(CONFIG_ERROR)?;
    crate::emulators::emulator_ini::set_or_add_windows(&mut next, "MemoryCards", &format!("Slot{slot}_Enable"), "true").ok_or(CONFIG_ERROR)?;
    crate::emulator_bios::write_emulator_config(&path, Some(&original), &next, CONFIG_ERROR).map(|_| ()).map_err(str::to_owned)
}

/// His press: each slot on a card file gets a folder card copied from it; the card file stays as it is.
pub fn switch(app: &tauri::AppHandle) -> Result<State, String> {
    let program = pcsx2_program(app).ok_or("PCSX2 isn't set up")?;
    let root = data_root(&program).ok_or("PCSX2's data folder isn't there")?;
    if pcsx2_running() { return Err("Close PCSX2 first".into()); }
    let config = std::fs::read_to_string(root.join("inis").join("PCSX2.ini")).map_err(|_| "PCSX2 hasn't made its settings yet; start it once".to_owned())?;
    let folder = memcards(&root, &config);
    let mut list = record();
    // 3.4.0 (code check 18): every card is read and converted before anything moves, so a bad slot 2 can't leave slot 1
    // switched with no record; a blank (never formatted) card has nothing to copy and is left alone.
    let mut ready = Vec::new();
    for slot in [1u8, 2] {
        let enabled = crate::emulators::emulator_ini::optional_windows_value(&config, "MemoryCards", &format!("Slot{slot}_Enable")).flatten()
            .is_none_or(|value| value.eq_ignore_ascii_case("true"));
        let name = crate::emulators::emulator_ini::optional_windows_value(&config, "MemoryCards", &format!("Slot{slot}_Filename")).flatten()
            .unwrap_or(if slot == 1 { "Mcd001.ps2" } else { "Mcd002.ps2" }).to_owned();
        let card = folder.join(&name);
        if !enabled || !card.is_file() { continue; }
        let bytes = std::fs::read(&card).map_err(|error| format!("Couldn't read {name} ({error})"))?;
        if unformatted(&bytes) { log(&format!("slot {slot}: {name} is blank (never formatted); nothing to copy, left as it is")); continue; }
        let files = convert(&bytes).map_err(|why| { log(&format!("slot {slot}: {name} not copied: {why}; nothing was changed")); format!("{name} couldn't be read: {why}") })?;
        ready.push((slot, name, files));
    }
    for (slot, name, files) in ready {
        let stem = Path::new(&name).file_stem().map(|stem| stem.to_string_lossy().into_owned()).unwrap_or_else(|| "Mcd".into());
        let target_name = format!("{stem} folder.ps2");
        let target = folder.join(&target_name);
        if target.exists() {
            // Made before (and he went back): PCSX2 points at it again, nothing is copied over it.
            set_slot(&root, slot, &target_name)?;
            log(&format!("slot {slot}: {target_name} was already there; PCSX2 uses it again, {name} stays untouched"));
            if let Some(entry) = list.iter_mut().find(|entry| entry.slot == slot) { entry.active = true; }
            let _ = keep_record(&list);
            continue;
        }
        let staging = folder.join(format!(".{target_name}.core-new"));
        let written: Result<usize, String> = (|| {
            for file in &files {
                let path = staging.join(&file.path);
                if let Some(parent) = path.parent() { std::fs::create_dir_all(parent).map_err(|error| error.to_string())?; }
                std::fs::write(&path, &file.bytes).map_err(|error| error.to_string())?;
            }
            // Read back: every file there, at its size.
            for file in &files {
                let size = std::fs::metadata(staging.join(&file.path)).map(|meta| meta.len()).unwrap_or(u64::MAX);
                if size != file.bytes.len() as u64 { return Err("a copied file didn't read back".into()); }
            }
            std::fs::rename(&staging, &target).map_err(|error| error.to_string())?;
            Ok(files.iter().filter_map(|file| file.path.components().next()).map(|part| part.as_os_str().to_owned())
                .filter(|part| part != "_pcsx2_superblock").collect::<std::collections::BTreeSet<_>>().len())
        })();
        let saves = match written {
            Ok(saves) => saves,
            Err(error) => {
                log(&format!("slot {slot}: the folder card wasn't made ({error}); {name} is untouched and still in use"));
                return Err("Couldn't make the folder card; the old card is untouched".into());
            }
        };
        set_slot(&root, slot, &target_name)?;
        log(&format!("slot {slot}: {saves} save folders copied from {name} into {target_name}; {name} is kept untouched; PCSX2 now uses the folder card"));
        list.retain(|entry| entry.slot != slot);
        list.push(Switched { slot, original: name, folder: target_name, at: crate::model::now(), saves, active: true });
        // Recorded as soon as it's done, so "go back" knows about it even if the next slot fails.
        if !keep_record(&list) { crate::log::warn("[core:ps2-card] the record of the switch couldn't be written; the cards themselves are fine"); }
    }
    Ok(state(app))
}

/// His press: PCSX2's slots go back to the card files they used. The folder cards stay, with any saves made since.
pub fn back(app: &tauri::AppHandle) -> Result<State, String> {
    let program = pcsx2_program(app).ok_or("PCSX2 isn't set up")?;
    let root = data_root(&program).ok_or("PCSX2's data folder isn't there")?;
    if pcsx2_running() { return Err("Close PCSX2 first".into()); }
    let mut list = record();
    for entry in list.iter_mut().filter(|entry| entry.active) {
        set_slot(&root, entry.slot, &entry.original)?;
        entry.active = false;
        log(&format!("slot {}: back on {}; {} stays, with any saves made since", entry.slot, entry.original, entry.folder));
    }
    let _ = keep_record(&list);
    Ok(state(app))
}

#[tauri::command]
pub async fn ps2_card_state(app: tauri::AppHandle) -> State { tauri::async_runtime::spawn_blocking(move || state(&app)).await.unwrap_or_default() }

#[tauri::command]
pub async fn ps2_card_switch(app: tauri::AppHandle) -> Result<State, String> {
    tauri::async_runtime::spawn_blocking(move || switch(&app)).await.map_err(|_| "Couldn't make the folder card".to_owned())?
}

#[tauri::command]
pub async fn ps2_card_back(app: tauri::AppHandle) -> Result<State, String> {
    tauri::async_runtime::spawn_blocking(move || back(&app)).await.map_err(|_| "Couldn't go back to the card".to_owned())?
}

#[cfg(test)]
mod tests {
    use super::*;

    fn entry(mode: u32, length: u32, cluster: u32, name: &str) -> Vec<u8> {
        let mut raw = vec![0u8; 512];
        raw[0..2].copy_from_slice(&(mode as u16).to_le_bytes());
        raw[4..8].copy_from_slice(&length.to_le_bytes());
        raw[0x08..0x10].copy_from_slice(&[0, 5, 4, 3, 2, 1, 0xEA, 0x07]); // 2026-01-02 03:04:05
        raw[0x10..0x14].copy_from_slice(&cluster.to_le_bytes());
        raw[0x18..0x20].copy_from_slice(&[0, 5, 4, 3, 2, 1, 0xEA, 0x07]);
        raw[0x40..0x40 + name.len()].copy_from_slice(name.as_bytes());
        raw
    }

    /// A small card: superblock, indirect FAT at cluster 8, FAT at 9, data from cluster 16; one save folder with two files.
    fn card(file_a: &[u8], file_b: &[u8]) -> Vec<u8> {
        let mut data = vec![0u8; 64 * 1024];
        data[..MAGIC.len()].copy_from_slice(MAGIC);
        data[0x1C..0x23].copy_from_slice(b"1.2.0.0");
        data[0x28..0x2A].copy_from_slice(&512u16.to_le_bytes());
        data[0x2A..0x2C].copy_from_slice(&2u16.to_le_bytes());
        data[0x2C..0x2E].copy_from_slice(&16u16.to_le_bytes());
        data[0x30..0x34].copy_from_slice(&64u32.to_le_bytes());
        data[0x34..0x38].copy_from_slice(&16u32.to_le_bytes());
        data[0x3C..0x40].copy_from_slice(&0u32.to_le_bytes());
        data[0x50..0x54].copy_from_slice(&8u32.to_le_bytes());
        for slot in 1..32 { data[0x50 + slot * 4..0x54 + slot * 4].copy_from_slice(&0xFFFF_FFFFu32.to_le_bytes()); }
        let cluster = |n: usize| n * 1024;
        data[cluster(8)..cluster(8) + 4].copy_from_slice(&9u32.to_le_bytes());
        let fat = [0x8000_0001u32, 0xFFFF_FFFF, 0x8000_0003, 0xFFFF_FFFF, 0x8000_0005, 0xFFFF_FFFF, 0xFFFF_FFFF];
        for (n, value) in fat.iter().enumerate() { data[cluster(9) + n * 4..cluster(9) + n * 4 + 4].copy_from_slice(&value.to_le_bytes()); }
        // Root: ".", "..", the save folder (2 clusters).
        let root = [entry(DEFAULT_DIR_MODE, 3, 0, "."), entry(DEFAULT_DIR_MODE, 0, 0, ".."), entry(DEFAULT_DIR_MODE, 4, 2, "BASLUS-21338GH2")].concat();
        data[cluster(16)..cluster(16) + root.len()].copy_from_slice(&root);
        let save = [entry(DEFAULT_DIR_MODE, 4, 2, "."), entry(DEFAULT_DIR_MODE, 0, 0, ".."),
            entry(DEFAULT_FILE_MODE, file_a.len() as u32, 4, "BASLUS-21338GH2"), entry(0x8417, file_b.len() as u32, 6, "icon.sys")].concat();
        data[cluster(18)..cluster(18) + save.len()].copy_from_slice(&save);
        data[cluster(20)..cluster(20) + file_a.len()].copy_from_slice(file_a);
        data[cluster(22)..cluster(22) + file_b.len()].copy_from_slice(file_b);
        data
    }

    #[test]
    fn a_blank_card_has_nothing_to_copy() {
        assert!(unformatted(&vec![0xFF; 8 * 1024 * 1024 + 16]));
        assert!(unformatted(&vec![0u8; 1024]));
        assert!(!unformatted(b""));
        assert!(!unformatted(&card(b"save", b"icon")));
    }

    #[test]
    fn a_card_becomes_a_folder_card_with_every_save_file() {
        let a: Vec<u8> = (0..1500u32).map(|n| (n % 251) as u8).collect();
        let b = b"icon bytes".to_vec();
        let files = convert(&card(&a, &b)).unwrap();
        let find = |path: &str| files.iter().find(|file| file.path == Path::new(path)).map(|file| file.bytes.clone());
        assert_eq!(find("BASLUS-21338GH2/BASLUS-21338GH2"), Some(a));
        assert_eq!(find("BASLUS-21338GH2/icon.sys"), Some(b));
        let superblock = find("_pcsx2_superblock").unwrap();
        assert_eq!(superblock.len(), 8192);
        assert_eq!(superblock[0x16], 0x6F, "PCSX2's IsFormatted check");
        let index = String::from_utf8(find("BASLUS-21338GH2/_pcsx2_index").unwrap()).unwrap();
        assert!(index.starts_with("$ROOT:\n  timeCreated: 1767323045\n"), "{index}");
        assert!(index.contains("'icon.sys':\n  order: 2\n"));
        // A file whose mode isn't the default keeps its raw entry; a standard one doesn't need it.
        assert!(find("BASLUS-21338GH2/_pcsx2_meta/icon.sys").is_some_and(|raw| raw.len() == 512));
        assert!(find("BASLUS-21338GH2/_pcsx2_meta/BASLUS-21338GH2").is_none());
    }

    #[test]
    fn a_card_with_its_ecc_bytes_reads_the_same() {
        let plain = card(b"save", b"icon");
        let mut with_ecc = Vec::new();
        for page in plain.chunks(PAGE) { with_ecc.extend_from_slice(page); with_ecc.extend_from_slice(&[0u8; 16]); }
        // A 64 KB card with ECC is 128 pages of 528 bytes.
        let files = convert(&with_ecc).unwrap();
        assert!(files.iter().any(|file| file.path == Path::new("BASLUS-21338GH2/BASLUS-21338GH2") && file.bytes == b"save"));
    }

    #[test]
    fn broken_cards_are_refused_not_guessed() {
        assert!(convert(b"not a card").is_err());
        let mut looping = card(b"save", b"icon");
        // The folder's chain points back at itself.
        looping[9 * 1024 + 3 * 4..9 * 1024 + 4 * 4].copy_from_slice(&0x8000_0002u32.to_le_bytes());
        assert!(convert(&looping).is_err());
        assert_eq!(host_name("A:B|C"), "A_B_C");
        assert_eq!(host_name("SAVE."), "SAVE_");
    }
}
