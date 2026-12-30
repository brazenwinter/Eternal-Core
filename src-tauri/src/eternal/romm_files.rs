//! Core 3.1.0 (Mark III plan, emulation item 3, "your whole RomM library"): games on Vonn's RomM server made of more
//! than one file. Core only READS from RomM: it downloads, never uploads, renames or deletes anything there.
//!
//! RomM (5.x, read from its public code on 23 Dec 2026) lists a game's files in `files` (each with its id, name, folder,
//! size, `crc_hash`, `md5_hash`, `sha1_hash` and `category`: game, dlc, update, manual…). A game made of a folder on the
//! server (multi-disc games, cue/bin and gdi disc images with their tracks, PS3 folders, a game with its updates and DLC)
//! has `has_multiple_files` or `multi`. Each file downloads on its own (`/api/roms/{id}/content/{name}?file_ids={file}`),
//! which RomM hands to nginx, so a download that breaks picks up where it stopped (HTTP Range). A whole-game zip is never
//! asked for.
//!
//! What lands on the PC, in the folder Aster's library refresh reads for the console (romm_target.rs):
//! - `<console folder>\<game folder>\…` with the game's own files as RomM keeps them (a PS3 folder stays a PS3 folder, a
//!   cue keeps its tracks beside it);
//! - a disc list (`<game>.m3u`) for a multi-disc game whose emulator reads one (DuckStation, RetroArch, Dolphin…), so
//!   the game is one tile. RomM's own list is used when the server has one. PCSX2 reads no list: its discs stay numbered
//!   in one folder, Aster's scan makes them one game, disc 1 starts and Game settings › Disc (or Change disc while
//!   playing, disc_change.rs) picks another;
//! - updates and DLC in `<game folder>\.core-extras\` (a dot folder Aster's scan skips, so they never show as games),
//!   then where the emulator expects them: Xenia's content folder (title and type read from the package itself), Cemu's
//!   mlc01 (from the update's meta.xml), RPCS3's own `--installpkg` (only Core's managed RPCS3, hidden, while it's
//!   closed). Eden and Azahar install them from their own menus; Core says so, and where the files are.
//!
//! Every file is checked against RomM's hash (SHA-1, else CRC32) when RomM has one. A file that doesn't match is
//! downloaded once more; a second miss stops the install and says so. Nothing says "fixed": his log decides
//! (`[core:romm] …` lines).

use serde::Serialize;
use serde_json::Value;
use std::path::{Component, Path, PathBuf};
use std::time::Duration;
use tokio::io::{AsyncReadExt, AsyncWriteExt};

/// Core's log lines for this part, "[core:romm] …". Never the server's address, username or password.
fn log(message: &str) { crate::log::info(&format!("[core:romm] {message}")); }
fn warn(message: &str) { crate::log::warn(&format!("[core:romm] {message}")); }

pub(crate) const EXTRAS: &str = ".core-extras";
pub(crate) const MARKER: &str = ".core-romm.json";

/// RomM's hashes of one file, lower case hex.
#[derive(Clone, Debug, Default, PartialEq)]
pub(crate) struct Hashes { pub sha1: Option<String>, pub md5: Option<String>, pub crc: Option<String> }

impl Hashes {
    pub(crate) fn of(value: &Value) -> Hashes {
        let read = |key: &str, length: usize| value.get(key).and_then(Value::as_str).map(|text| text.trim().to_ascii_lowercase())
            .filter(|text| text.len() == length && text.bytes().all(|byte| byte.is_ascii_hexdigit()));
        Hashes { sha1: read("sha1_hash", 40), md5: read("md5_hash", 32), crc: read("crc_hash", 8) }
    }
    pub(crate) fn any(&self) -> bool { self.sha1.is_some() || self.crc.is_some() }
}

/// One file of a game on the server.
#[derive(Clone, Debug, PartialEq)]
pub(crate) struct RomFile {
    pub id: u64,
    pub name: String,
    /// Where it goes inside the game's folder (its subfolders on the server kept).
    pub relative: PathBuf,
    pub size: Option<u64>,
    pub hashes: Hashes,
    /// RomM's category: "game", "dlc", "update", "manual"… (None reads as the game).
    pub category: Option<String>,
}

#[derive(Clone, Copy, Debug, PartialEq, Eq)]
pub(crate) enum Kind { Game, Update, Dlc, Other }

impl RomFile {
    pub(crate) fn kind(&self) -> Kind {
        let named = self.category.as_deref().map(str::to_ascii_lowercase);
        // Older RomM gives no category: the first subfolder's name says it ("update", "dlc"…), as RomM itself reads it.
        let folder = self.relative.components().next().filter(|_| self.relative.components().count() > 1)
            .map(|part| part.as_os_str().to_string_lossy().to_ascii_lowercase());
        match named.as_deref().or(folder.as_deref()) {
            None | Some("game") => Kind::Game,
            Some("update" | "updates") => Kind::Update,
            Some("dlc" | "dlcs") => Kind::Dlc,
            // RomM's "patch" is a ROM patch (IPS, BPS), not a game update.
            Some("patch" | "patches" | "manual" | "manuals" | "walkthrough" | "soundtrack" | "screenshot" | "screenshots" | "cheat" | "cheats" | "hack" | "hacks"
                | "mod" | "mods" | "demo" | "demos" | "translation" | "translations" | "prototype" | "prototypes") => Kind::Other,
            // Any other folder name is part of the game (a PS3 game's PS3_GAME, a disc's tracks in a subfolder).
            _ => Kind::Game,
        }
    }
}

/// A path RomM gave, made safe inside Core's folder: plain names only, no drive, no "..", no hidden first part.
pub(crate) fn safe_relative(text: &str) -> Option<PathBuf> {
    let text = text.replace('\\', "/");
    let mut out = PathBuf::new();
    for part in text.split('/').filter(|part| !part.is_empty() && *part != ".") {
        super::romm::safe_name(part)?;
        out.push(part);
    }
    let plain = out.components().all(|part| matches!(part, Component::Normal(_)));
    (plain && out.components().count() > 0 && out.components().count() <= 12).then_some(out)
}

/// The game's files from RomM's answer for one ROM (`/api/roms/{id}`, or the list's entry when it carries them).
pub(crate) fn files_of(rom: &Value) -> Vec<RomFile> {
    let folder = ["fs_path", "fs_name"].iter().map(|key| rom.get(*key).and_then(Value::as_str).unwrap_or("")).collect::<Vec<_>>();
    let rom_full = format!("{}/{}", folder[0].trim_end_matches('/'), folder[1]).replace('\\', "/");
    rom.get("files").and_then(Value::as_array).into_iter().flatten().filter_map(|file| {
        let id = file.get("id")?.as_u64()?;
        let name = file.get("file_name")?.as_str()?.to_string();
        super::romm::safe_name(&name)?;
        let full = file.get("full_path").and_then(Value::as_str).map(str::to_string).unwrap_or_else(||
            format!("{}/{name}", file.get("file_path").and_then(Value::as_str).unwrap_or("").trim_end_matches('/'))).replace('\\', "/");
        // Inside the game's folder on the server; a single file's own path is just its name.
        let inside = full.strip_prefix(&format!("{rom_full}/")).unwrap_or(&name);
        let relative = safe_relative(inside).or_else(|| safe_relative(&name))?;
        Some(RomFile {
            id, name, relative,
            size: file.get("file_size_bytes").and_then(Value::as_u64),
            hashes: Hashes::of(file),
            category: file.get("category").and_then(Value::as_str).map(str::to_string),
        })
    }).collect()
}

/// Whether RomM keeps this game as several files (a folder on the server).
pub(crate) fn is_multi(rom: &Value) -> bool {
    rom.get("multi").and_then(Value::as_bool) == Some(true)
        || rom.get("has_multiple_files").and_then(Value::as_bool) == Some(true)
        || rom.get("has_nested_single_file").and_then(Value::as_bool) == Some(true)
        || rom.get("files").and_then(Value::as_array).is_some_and(|files| files.len() > 1)
}

// ——— Discs ———

/// The disc number in a file name: "(Disc 2)", "(Disc 2 of 3)", "Disc 2", "CD2", "(Disk B)".
pub(crate) fn disc_number(name: &str) -> Option<u16> {
    let lower = name.to_ascii_lowercase();
    let bytes = lower.as_bytes();
    for word in ["disc", "disk", "cd"] {
        let mut from = 0;
        while let Some(found) = lower[from..].find(word) {
            let at = from + found;
            from = at + word.len();
            // A whole word: "Discworld" or "Discovery" isn't a disc.
            if at > 0 && bytes[at - 1].is_ascii_alphanumeric() { continue; }
            let rest = lower[at + word.len()..].trim_start_matches([' ', '_', '-']);
            let digits: String = rest.chars().take_while(char::is_ascii_digit).collect();
            if let Ok(number) = digits.parse::<u16>() {
                if (1..=20).contains(&number) && !rest[digits.len()..].starts_with(|c: char| c.is_ascii_alphanumeric()) {
                    return Some(number);
                }
                continue;
            }
            // "Disk A", "Disc B" as letters.
            let mut letters = rest.chars();
            if let (Some(letter @ 'a'..='h'), next) = (letters.next(), letters.next()) {
                if next.is_none_or(|c| !c.is_ascii_alphanumeric()) { return Some(letter as u16 - 'a' as u16 + 1); }
            }
        }
    }
    None
}

const SHEETS: [&str; 3] = ["cue", "gdi", "ccd"];
const IMAGES: [&str; 13] = ["chd", "iso", "cso", "zso", "pbp", "rvz", "gcz", "wbfs", "ciso", "cdi", "mds", "nrg", "wia"];

fn ext(path: &Path) -> String { path.extension().map(|ext| ext.to_string_lossy().to_ascii_lowercase()).unwrap_or_default() }

/// The discs a player starts, in order, when the game is several numbered discs (two or more, each number once).
/// Disc sheets (cue, gdi, ccd) stand for their tracks; with none, whole disc images (chd, iso…).
pub(crate) fn discs(game: &[RomFile]) -> Vec<(u16, PathBuf)> {
    let pick = |kinds: &[&str]| game.iter().filter(|file| kinds.contains(&ext(&file.relative).as_str()))
        .map(|file| file.relative.clone()).collect::<Vec<_>>();
    let mut entries = pick(&SHEETS);
    if entries.is_empty() { entries = pick(&IMAGES); }
    let mut numbered: Vec<(u16, PathBuf)> = Vec::new();
    for entry in entries {
        // The file's own name first, then its folder's ("Disc 2/game.cue").
        let named = entry.iter().rev().find_map(|part| disc_number(&part.to_string_lossy()));
        let Some(number) = named else { return Vec::new() };
        if numbered.iter().any(|(existing, _)| *existing == number) { return Vec::new(); }
        numbered.push((number, entry));
    }
    numbered.sort();
    if numbered.len() >= 2 { numbered } else { Vec::new() }
}

/// The disc list's text: one disc a line, paths from the list's own folder, Windows' separators.
pub(crate) fn m3u_text(discs: &[(u16, PathBuf)]) -> String {
    discs.iter().map(|(_, path)| path.to_string_lossy().replace('/', "\\")).collect::<Vec<_>>().join("\r\n") + "\r\n"
}

/// The disc list's name: the game's folder name, so the tile reads as the game.
pub(crate) fn m3u_name(folder: &str) -> String {
    let stem = folder.trim().trim_end_matches(['.', ' ']);
    format!("{}.m3u", if stem.is_empty() { "Game" } else { stem })
}

/// What Core does with a game's files: the game's own, the updates and DLC (to place), and what it leaves on the server.
#[derive(Debug, Default)]
pub(crate) struct Plan {
    pub game: Vec<RomFile>,
    pub extras: Vec<RomFile>,
    pub left: usize,
}

pub(crate) fn plan(files: Vec<RomFile>) -> Plan {
    let mut plan = Plan::default();
    for file in files {
        match file.kind() {
            Kind::Game => plan.game.push(file),
            Kind::Update | Kind::Dlc => plan.extras.push(file),
            Kind::Other => plan.left += 1,
        }
    }
    plan
}

/// The file that tells romm_target.rs which folder this game goes in: its disc list, its first disc, a PS3 game's
/// EBOOT.BIN, else its biggest file.
pub(crate) fn probe_name(plan: &Plan, list: Option<&str>) -> String {
    if let Some(list) = list { return list.to_string(); }
    if let Some((_, first)) = discs(&plan.game).first() { return first.file_name().map(|name| name.to_string_lossy().into_owned()).unwrap_or_default(); }
    main_file(&plan.game).map(|file| file.name.clone()).unwrap_or_default()
}

/// Core 3.4.0 (N0193): the one file a single-disc game starts from, for the probe and the launch alike: a PS3 game's
/// `EBOOT.BIN`, else a disc sheet (cue, gdi, ccd) over its tracks, else a disc image, else the biggest file.
pub(crate) fn main_file(game: &[RomFile]) -> Option<&RomFile> {
    let biggest = |kinds: &[&str]| game.iter().filter(|file| kinds.contains(&ext(&file.relative).as_str())).max_by_key(|file| file.size.unwrap_or(0));
    game.iter().filter(|file| file.name.eq_ignore_ascii_case("EBOOT.BIN"))
        .min_by_key(|file| (!file.relative.to_string_lossy().to_ascii_uppercase().contains("USRDIR"), file.relative.components().count()))
        .or_else(|| biggest(&SHEETS)).or_else(|| biggest(&IMAGES))
        .or_else(|| xbox360_package_file(game))
        .or_else(|| game.iter().max_by_key(|file| file.size.unwrap_or(0)))
}

/// Core 4.0.0 (his 29 Dec "Xbox 360 games … wont install from romm"): a Games on Demand game kept as a folder, its package
/// file (no extension) beside a `<name>.data` folder of parts. The package is what Xenia and the library start, never the
/// biggest part (`Data0000…`, which has no extension either).
fn xbox360_package_file(game: &[RomFile]) -> Option<&RomFile> {
    let key = |path: &Path| path.to_string_lossy().replace('\\', "/").to_ascii_lowercase();
    game.iter().filter(|file| file.relative.extension().is_none()).find(|file| {
        let parts = format!("{}.data/", key(&file.relative));
        game.iter().any(|other| key(&other.relative).starts_with(&parts))
    })
}

/// Core 4.0.0: an Xbox 360 file with no extension that came from RomM is checked as the library's scan checks it
/// (rom_discovery.rs `xbox360_download`): a game package (arcade, Games on Demand or a demo, not an update, DLC or save),
/// with all of its parts. Any other file (an .iso) is left to the refresh as before. Nothing is deleted either way.
pub(crate) fn xbox360_check(path: &Path) -> Result<(), String> {
    if path.extension().is_some() { return Ok(()); }
    let Some((name, title)) = crate::emulators::rom_discovery::xbox360_download(path) else {
        warn(&format!("Xbox 360 file {}: not a game package (an update, DLC or save?), kept as it is", path.display()));
        return Err("RomM's file isn't an Xbox 360 game package: it may be an update, DLC or a save".into());
    };
    if !crate::xenia_achievements::package_complete(path) {
        warn(&format!("Xbox 360 package {title}: parts missing in its .data folder, kept as it is"));
        return Err(format!("{name} came without all of its parts: try Install again"));
    }
    log(&format!("Xbox 360 package {title}: a complete game package"));
    Ok(())
}

// ——— Hashes ———

fn crc32_table() -> [u32; 256] {
    let mut table = [0u32; 256];
    for (index, entry) in table.iter_mut().enumerate() {
        let mut value = index as u32;
        for _ in 0..8 { value = if value & 1 != 0 { 0xEDB8_8320 ^ (value >> 1) } else { value >> 1 }; }
        *entry = value;
    }
    table
}

/// CRC32 (the zip one) of some bytes, continuing from `crc` (start with 0).
pub(crate) fn crc32_update(table: &[u32; 256], crc: u32, bytes: &[u8]) -> u32 {
    let mut value = !crc;
    for byte in bytes { value = table[((value ^ u32::from(*byte)) & 0xFF) as usize] ^ (value >> 8); }
    !value
}

/// How a file compares with RomM's hash.
#[derive(Debug, PartialEq, Eq, Clone, Copy)]
pub(crate) enum Check { Matched, Mismatch, Unchecked }

/// Reads the file once and compares it with RomM's SHA-1, else its CRC32. MD5 alone isn't checked (no MD5 here).
pub(crate) async fn check(path: &Path, hashes: &Hashes) -> Result<Check, String> {
    use sha1::{Digest, Sha1};
    if !hashes.any() { return Ok(Check::Unchecked); }
    let mut file = tokio::fs::File::open(path).await.map_err(|error| error.to_string())?;
    let table = crc32_table();
    let mut sha = Sha1::new();
    let mut crc = 0u32;
    let mut buffer = vec![0u8; 1 << 20];
    loop {
        let read = file.read(&mut buffer).await.map_err(|error| error.to_string())?;
        if read == 0 { break; }
        if hashes.sha1.is_some() { sha.update(&buffer[..read]); } else { crc = crc32_update(&table, crc, &buffer[..read]); }
    }
    let same = match (&hashes.sha1, &hashes.crc) {
        (Some(expected), _) => format!("{:x}", sha.finalize()) == *expected,
        (None, Some(expected)) => format!("{crc:08x}") == *expected,
        _ => return Ok(Check::Unchecked),
    };
    Ok(if same { Check::Matched } else { Check::Mismatch })
}

// ——— Downloads that resume ———

pub(crate) const CANCELED: &str = "Canceled";
const BROKE: &str = "The download broke off";

/// What to ask the server for after a break: the bytes from `have` on, when there are any.
pub(crate) fn range_from(have: u64, size: Option<u64>) -> Option<String> {
    (have > 0 && size.is_none_or(|size| have < size)).then(|| format!("bytes={have}-"))
}

/// Whether a 206's Content-Range starts where the part file ends ("bytes 1000-1999/2000").
pub(crate) fn resumes_at(content_range: Option<&str>, have: u64) -> bool {
    content_range.and_then(|text| text.trim().strip_prefix("bytes ")).and_then(|rest| rest.split('-').next())
        .and_then(|start| start.trim().parse::<u64>().ok()) == Some(have)
}

/// The part file beside a target: "game.iso" → "game.iso.part".
pub(crate) fn part_of(target: &Path) -> PathBuf {
    let mut name = target.file_name().map(|name| name.to_os_string()).unwrap_or_default();
    name.push(".part");
    target.with_file_name(name)
}

/// One request's answer streamed into the part file. `Ok(true)` when the file is whole.
async fn stream(url: &str, part: &Path, size: Option<u64>, progress: &mut (dyn FnMut(u64) -> bool + Send)) -> Result<bool, String> {
    let have = tokio::fs::metadata(part).await.map(|meta| meta.len()).unwrap_or(0);
    if size.is_some_and(|size| have == size) { return Ok(true); }
    let mut request = super::romm::client().get(url).header("Authorization", super::romm::authorization()?);
    let range = range_from(have, size);
    if let Some(range) = &range { request = request.header(reqwest::header::RANGE, range.as_str()); }
    let mut response = request.send().await.map_err(|_| BROKE.to_string())?;
    let status = response.status().as_u16();
    if status == 416 {
        // The server says there's nothing after what we have: a part file longer than the file starts over.
        let _ = tokio::fs::remove_file(part).await;
        return Err(BROKE.into());
    }
    if status == 401 || status == 403 { return Err("RomM didn't accept the username or password".into()); }
    if !(200..300).contains(&status) { return Err(format!("RomM answered {status}")); }
    let content_type = response.headers().get(reqwest::header::CONTENT_TYPE).and_then(|value| value.to_str().ok()).unwrap_or("").to_ascii_lowercase();
    // Core 3.4.0 (N0195): the file's name sits encoded at the end of the address (`Game%2Ezip`), so it is decoded first.
    let last = url.split('?').next().unwrap_or("").rsplit('/').next().unwrap_or("");
    let zip_wanted = Path::new(&*percent_encoding::percent_decode_str(last).decode_utf8_lossy()).extension().is_some_and(|ext| ext.eq_ignore_ascii_case("zip"));
    if content_type.contains("application/zip") && !zip_wanted && url.contains("file_ids=") {
        return Err("Your RomM sent the whole game as one zip, not its files: it may be older than RomM 3".into());
    }
    let append = status == 206 && resumes_at(response.headers().get(reqwest::header::CONTENT_RANGE).and_then(|value| value.to_str().ok()), have);
    if have > 0 { log(&format!("resume: {} of {} bytes already here, {}", have, size.unwrap_or(0), if append { "picking up" } else { "server sent it all again, starting over" })); }
    let mut file = if append {
        tokio::fs::OpenOptions::new().append(true).open(part).await
    } else {
        tokio::fs::File::create(part).await
    }.map_err(|error| error.to_string())?;
    let mut received = if append { have } else { 0 };
    loop {
        let chunk = match response.chunk().await {
            Ok(Some(chunk)) => chunk,
            Ok(None) => break,
            Err(_) => { let _ = file.flush().await; return Err(BROKE.into()); }
        };
        file.write_all(&chunk).await.map_err(|error| error.to_string())?;
        received += chunk.len() as u64;
        if !progress(chunk.len() as u64) { let _ = file.flush().await; return Err(CANCELED.into()); }
    }
    file.flush().await.map_err(|error| error.to_string())?;
    Ok(size.is_none_or(|size| received >= size))
}

/// Downloads one file to `target` through `<target>.part`: a break picks up where it stopped (three tries in a row,
/// and again at the next Install), the file is checked against RomM's hash and fetched once more if it doesn't match.
/// `progress(bytes)` is told every chunk; returning false cancels (the part file goes).
pub(crate) async fn fetch(url: &str, target: &Path, size: Option<u64>, hashes: &Hashes, label: &str,
    progress: &mut (dyn FnMut(u64) -> bool + Send)) -> Result<Check, String> {
    let part = part_of(target);
    // A part file left by an earlier try (a break, or Core closed) counts as already received.
    let earlier = tokio::fs::metadata(&part).await.map(|meta| meta.len()).unwrap_or(0);
    if earlier > 0 && !progress(earlier) { return Err(CANCELED.into()); }
    for attempt in 1..=2 {
        let mut tries = 0;
        loop {
            let before = tokio::fs::metadata(&part).await.map(|meta| meta.len()).unwrap_or(0);
            match stream(url, &part, size, progress).await {
                Ok(true) => break,
                Ok(false) => { tries += 1; }
                Err(error) if error == CANCELED => { let _ = tokio::fs::remove_file(&part).await; return Err(error); }
                Err(error) if error == BROKE => { tries += 1; }
                Err(error) => return Err(error),
            }
            // N0204 (Core 4.0.0): only breaks in a row with nothing new stop it; a break after more arrived counts as the first.
            if tokio::fs::metadata(&part).await.map(|meta| meta.len()).unwrap_or(0) > before { tries = 1; }
            if tries >= 4 { warn(&format!("{label}: the download kept breaking off; Install picks up where it stopped")); return Err(BROKE.into()); }
            let wait = [3u64, 10, 30][(tries - 1).min(2)];
            log(&format!("{label}: broke off, picking up again in {wait} s (try {tries})"));
            tokio::time::sleep(Duration::from_secs(wait)).await;
        }
        let checked = check(&part, hashes).await?;
        match checked {
            Check::Mismatch if attempt == 1 => {
                warn(&format!("{label}: didn't match RomM's hash, downloading it once more"));
                let _ = tokio::fs::remove_file(&part).await;
                continue;
            }
            Check::Mismatch => {
                warn(&format!("{label}: didn't match RomM's hash twice; stopped"));
                let _ = tokio::fs::remove_file(&part).await;
                return Err(format!("{label} didn't match the copy on your RomM, twice"));
            }
            _ => {}
        }
        if let Some(parent) = target.parent() { tokio::fs::create_dir_all(parent).await.map_err(|error| error.to_string())?; }
        let _ = tokio::fs::remove_file(target).await;
        tokio::fs::rename(&part, target).await.map_err(|error| error.to_string())?;
        log(&format!("{label}: in place, {}", match checked { Check::Matched => "matches RomM's hash", _ => "RomM gave no hash to check" }));
        return Ok(checked);
    }
    Err(format!("{label} didn't match the copy on your RomM, twice"))
}

/// The address of one file of a game on the server.
pub(crate) fn file_url(base: &str, rom: u64, file: &RomFile) -> String {
    let name = percent_encoding::utf8_percent_encode(&file.name, percent_encoding::NON_ALPHANUMERIC);
    format!("{base}/api/roms/{rom}/content/{name}?file_ids={}", file.id)
}

/// Whether a file already on the PC is the server's (same size, and the hash when RomM gives one).
async fn already_here(path: &Path, file: &RomFile) -> bool {
    let Ok(meta) = tokio::fs::metadata(path).await else { return false };
    if !meta.is_file() || file.size.is_some_and(|size| size != meta.len()) { return false; }
    !matches!(check(path, &file.hashes).await, Ok(Check::Mismatch) | Err(_))
}

// ——— Updates and DLC ———

/// One placed (or waiting) update or DLC, for the marker file and the page's line.
#[derive(Serialize, Clone, Debug, PartialEq)]
#[serde(rename_all = "camelCase")]
pub struct Extra {
    pub file: String,
    pub kind: &'static str,
    pub placed: bool,
    pub note: String,
}

/// An Xbox 360 package's title and content type, read from its header (CON, LIVE or PIRS): (title, type) as 8 hex digits.
pub(crate) fn xbox360_package(header: &[u8]) -> Option<(String, String)> {
    if header.len() < 0x364 || !matches!(&header[..4], b"CON " | b"LIVE" | b"PIRS") { return None; }
    let word = |at: usize| u32::from_be_bytes([header[at], header[at + 1], header[at + 2], header[at + 3]]);
    let (kind, title) = (word(0x344), word(0x360));
    (title != 0).then(|| (format!("{title:08X}"), format!("{kind:08X}")))
}

/// A Wii U title's id from its meta.xml: ("0005000e", "101c9500").
pub(crate) fn wiiu_title(meta: &str) -> Option<(String, String)> {
    let start = meta.find("<title_id")?;
    let body = &meta[start..];
    let open = body.find('>')? + 1;
    let close = body.find("</title_id>")?;
    let id = body.get(open..close)?.trim().to_ascii_lowercase();
    (id.len() == 16 && id.bytes().all(|byte| byte.is_ascii_hexdigit())).then(|| (id[..8].to_string(), id[8..].to_string()))
}

fn copy_tree(from: &Path, to: &Path, budget: &mut usize) -> std::io::Result<()> {
    std::fs::create_dir_all(to)?;
    for entry in std::fs::read_dir(from)?.flatten() {
        *budget = budget.saturating_sub(1);
        if *budget == 0 { return Err(std::io::Error::other("too many files")); }
        let kind = entry.file_type()?;
        let target = to.join(entry.file_name());
        if kind.is_dir() { copy_tree(&entry.path(), &target, budget)?; } else if kind.is_file() { std::fs::copy(entry.path(), &target)?; }
    }
    Ok(())
}

/// Xenia's content folder: beside the program when it's portable, else Documents\Xenia\content.
fn xenia_content(executable: &Path) -> Option<PathBuf> {
    let root = executable.parent()?;
    if root.join("portable.txt").is_file() { return Some(root.join("content")); }
    // 3.2.0: the Documents folder Xenia really uses (Windows' known one, which OneDrive may have moved, or %USERPROFILE%\Documents).
    crate::eternal::core_folders::emulator_documents("Xenia", &[r"Xenia\content"]).map(|documents| documents.join("Xenia").join("content"))
}

/// Cemu's mlc01: its settings' mlc_path, a portable folder, beside the program, else roaming AppData.
fn cemu_mlc(executable: &Path) -> Option<PathBuf> {
    let root = executable.parent()?;
    let portable = root.join("portable");
    let settings = [portable.join("settings.xml"), root.join("settings.xml")].into_iter().find(|path| path.is_file())
        .and_then(|path| std::fs::read_to_string(path).ok());
    if let Some(text) = settings {
        if let (Some(open), Some(close)) = (text.find("<mlc_path>"), text.find("</mlc_path>")) {
            let value = text.get(open + 10..close).unwrap_or("").trim();
            if !value.is_empty() && Path::new(value).is_absolute() { return Some(PathBuf::from(value)); }
        }
    }
    if portable.is_dir() { return Some(portable.join("mlc01")); }
    if root.join("mlc01").is_dir() { return Some(root.join("mlc01")); }
    std::env::var_os("APPDATA").map(|appdata| PathBuf::from(appdata).join("Cemu").join("mlc01"))
}

fn running(executable: &Path) -> bool {
    executable.file_name().and_then(|name| name.to_str()).is_some_and(crate::eternal::procs::running)
}

/// RPCS3 installs a .pkg itself, hidden, when it's Core's managed copy and closed.
fn rpcs3_install(executable: &Path, package: &Path) -> Result<(), String> {
    if running(executable) { return Err("RPCS3 is open: close it and press Install again".into()); }
    let name = executable.file_name().and_then(|name| name.to_str()).unwrap_or("");
    if !crate::emulators::managed_emulator(executable, "rpcs3", name, ".aster-package") {
        return Err("Install it from RPCS3's File menu".into());
    }
    let mut command = std::process::Command::new(executable);
    command.arg("--headless").arg("--installpkg").arg(package).current_dir(executable.parent().ok_or("RPCS3's folder")?);
    #[cfg(windows)]
    {
        use std::os::windows::process::CommandExt;
        use windows_sys::Win32::{System::Threading::CREATE_NO_WINDOW, UI::WindowsAndMessaging::SW_HIDE};
        command.creation_flags(CREATE_NO_WINDOW).show_window(SW_HIDE as u16);
    }
    // Core 3.4.0 (N0197): the window is hidden, so a dialog would hold the install for good; after a generous wait the
    // hidden RPCS3 is closed and the package is left for RPCS3's own menu.
    let mut child = command.spawn().map_err(|_| "RPCS3 didn't start".to_string())?;
    let until = std::time::Instant::now() + std::time::Duration::from_secs(30 * 60);
    let status = loop {
        match child.try_wait() {
            Ok(Some(status)) => break status,
            Ok(None) if std::time::Instant::now() < until => std::thread::sleep(std::time::Duration::from_millis(500)),
            _ => {
                let _ = child.kill();
                let _ = child.wait();
                log(&format!("RPCS3 package install of {} closed after 30 minutes with no end", package.file_name().map(|name| name.to_string_lossy()).unwrap_or_default()));
                return Err("RPCS3 didn't finish installing it: install it from RPCS3's File menu".into());
            }
        }
    };
    if status.success() { Ok(()) } else { Err(format!("RPCS3 didn't install it (exit {})", status.code().unwrap_or(-1))) }
}

/// Puts the downloaded updates and DLC where the console's emulator reads them. Blocking: run off the main thread.
pub(crate) fn place_extras(console: &str, preset: &str, executable: &Path, folder: &Path, extras: &[RomFile]) -> Vec<Extra> {
    let base = folder.join(EXTRAS);
    let mut out = Vec::new();
    let mut done_wiiu: Vec<PathBuf> = Vec::new();
    for file in extras {
        let path = base.join(&file.relative);
        let kind = if file.kind() == Kind::Dlc { "dlc" } else { "update" };
        let mut extra = Extra { file: file.name.clone(), kind, placed: false, note: String::new() };
        let lower = ext(&path);
        match (console, preset) {
            ("xbox360", "xenia") => {
                let header = std::fs::File::open(&path).ok().and_then(|mut handle| {
                    use std::io::Read;
                    let mut bytes = vec![0u8; 0x400];
                    handle.read_exact(&mut bytes).ok().map(|_| bytes)
                });
                match (header.as_deref().and_then(xbox360_package), xenia_content(executable)) {
                    (Some((title, kind)), Some(content)) => {
                        let target = content.join("0000000000000000").join(&title).join(&kind).join(&file.name);
                        let copied = target.parent().map(std::fs::create_dir_all).transpose().and_then(|_| std::fs::copy(&path, &target));
                        extra.placed = copied.is_ok();
                        extra.note = if extra.placed { format!("In Xenia's content folder ({title}, {kind})") } else { "Couldn't copy it to Xenia's content folder".into() };
                    }
                    (None, _) => extra.note = "Not an Xbox 360 package Core can read".into(),
                    (_, None) => extra.note = "Couldn't find Xenia's content folder".into(),
                }
            }
            ("wiiu", "cemu") => {
                // The folder that holds meta\meta.xml is one title (code, content, meta).
                let Some(title_root) = path.ancestors().skip(1).take_while(|dir| dir.starts_with(&base))
                    .find(|dir| dir.join("meta").join("meta.xml").is_file()).map(Path::to_owned) else {
                    extra.note = if lower == "wua" { "Cemu reads updates inside a .wua by itself".into() } else { "Not a Wii U title folder Core can place".into() };
                    out.push(extra);
                    continue;
                };
                if done_wiiu.contains(&title_root) { continue; }
                done_wiiu.push(title_root.clone());
                let meta = std::fs::read_to_string(title_root.join("meta").join("meta.xml")).unwrap_or_default();
                if running(executable) { extra.note = "Cemu is open: close it and press Install again".into(); }
                else if let (Some((high, low)), Some(mlc)) = (wiiu_title(&meta), cemu_mlc(executable)) {
                    let target = mlc.join("usr").join("title").join(&high).join(&low);
                    let mut budget = 200_000;
                    extra.placed = copy_tree(&title_root, &target, &mut budget).is_ok();
                    extra.file = title_root.file_name().map(|name| name.to_string_lossy().into_owned()).unwrap_or(extra.file);
                    extra.note = if extra.placed { format!("In Cemu's mlc01 ({high}{low})") } else { "Couldn't copy it into Cemu's mlc01".into() };
                } else { extra.note = "Couldn't read the title's meta.xml or find Cemu's mlc01".into(); }
            }
            ("ps3", "rpcs3") if lower == "pkg" => match rpcs3_install(executable, &path) {
                Ok(()) => { extra.placed = true; extra.note = "Installed by RPCS3".into(); }
                Err(why) => extra.note = why,
            },
            ("ps3", "rpcs3") if lower == "rap" => {
                let data = executable.parent().and_then(|root| crate::emulator_bios::rpcs3_data_root(root, std::env::var_os("RPCS3_CONFIG_DIR").as_deref()));
                match data {
                    Some(data) => {
                        let target = data.join("dev_hdd0").join("home").join("00000001").join("exdata").join(&file.name);
                        extra.placed = target.parent().map(std::fs::create_dir_all).transpose().and_then(|_| std::fs::copy(&path, &target)).is_ok();
                        extra.note = if extra.placed { "License in RPCS3's exdata".into() } else { "Couldn't copy the license into RPCS3".into() };
                    }
                    None => extra.note = "Couldn't find RPCS3's dev_hdd0".into(),
                }
            }
            ("switch", _) => extra.note = "Eden installs it from File › Install Files to NAND".into(),
            ("3ds", _) => extra.note = "Azahar installs it from File › Install CIA".into(),
            _ => extra.note = "Core doesn't know where this emulator reads it".into(),
        }
        out.push(extra);
    }
    out
}

/// The line the game page and the install notice show about updates and DLC, or None when there are none.
pub(crate) fn extras_line(extras: &[Extra]) -> Option<String> {
    if extras.is_empty() { return None; }
    let placed = extras.iter().filter(|extra| extra.placed).count();
    let waiting: Vec<&Extra> = extras.iter().filter(|extra| !extra.placed).collect();
    let count = |n: usize| if n == 1 { "1 update or DLC".to_string() } else { format!("{n} updates and DLC") };
    Some(match (placed, waiting.first()) {
        (_, None) => format!("{} placed for the emulator", count(placed)),
        (0, Some(first)) => format!("{} waiting. {}", count(waiting.len()), first.note),
        (_, Some(first)) => format!("{} placed, {} waiting. {}", count(placed), waiting.len(), first.note),
    })
}

/// What Core wrote beside a game it downloaded from RomM: which ROM, its disc list, and its updates and DLC.
#[derive(Serialize, serde::Deserialize, Clone, Debug, Default)]
#[serde(rename_all = "camelCase")]
pub struct Marker {
    pub rom: u64,
    pub console: String,
    pub files: usize,
    pub playlist: Option<String>,
    pub discs: usize,
    #[serde(default)]
    pub extras: Vec<serde_json::Value>,
}

/// The outcome of one game's download: the file the library launches, and a line for the notice.
pub(crate) struct Installed { pub file: PathBuf, pub note: Option<String> }

/// Where a multi-file game goes and how: its folder, its files, its discs and its disc list (made or RomM's own).
pub(crate) struct Layout {
    pub folder: PathBuf,
    pub plan: Plan,
    pub discs: Vec<(u16, PathBuf)>,
    pub own_list: Option<PathBuf>,
    pub list_name: Option<String>,
}

/// The game's folder in the one Aster's refresh reads for the console, or what the console's emulator lacks. No download.
pub(crate) fn layout(settings: &crate::store::Settings, console: &str, rom: &Value) -> Result<Result<Layout, super::romm::Missing>, String> {
    let folder_name = rom.get("fs_name").and_then(Value::as_str).filter(|name| super::romm::safe_name(name).is_some())
        .ok_or("That game's folder name doesn't look right")?.to_string();
    let plan = plan(files_of(rom));
    if plan.game.is_empty() { return Err("RomM lists no game files for it".into()); }
    let disc_list = discs(&plan.game);
    // Core 3.4.0 (N0196): RomM's own disc list counts only for an emulator that opens lists; otherwise the numbered discs do.
    let own_list = plan.game.iter().find(|file| matches!(ext(&file.relative).as_str(), "m3u" | "m3u8")).map(|file| file.relative.clone())
        .filter(|path| super::romm::place(settings, console, &path.file_name().map(|name| name.to_string_lossy().into_owned()).unwrap_or_default()).is_ok());
    // A disc list only where the console's emulator reads one (PCSX2 doesn't: its discs stay numbered).
    let list_name = (!disc_list.is_empty() && own_list.is_none()).then(|| m3u_name(&folder_name))
        .filter(|name| super::romm::place(settings, console, name).is_ok());
    let probe = own_list.as_ref().map(|path| path.to_string_lossy().into_owned()).or_else(|| list_name.clone());
    Ok(match super::romm::place(settings, console, &probe_name(&plan, probe.as_deref())) {
        Ok(target) => Ok(Layout { folder: target.join(&folder_name), plan, discs: disc_list, own_list, list_name }),
        Err(missing) => Err(missing),
    })
}

/// The bytes Core downloads for a game: its own files and its updates and DLC (not manuals and the like).
pub(crate) fn download_size(rom: &Value) -> Option<u64> {
    let plan = plan(files_of(rom));
    let sizes: Vec<u64> = plan.game.iter().chain(plan.extras.iter()).filter_map(|file| file.size).collect();
    (!sizes.is_empty()).then(|| sizes.iter().sum())
}

/// Downloads every file of a multi-file game into `<target>\<folder>`, writes its disc list where the emulator reads
/// one, and places its updates and DLC. `progress(bytes)` as in `fetch`.
pub(crate) async fn install_game(base: &str, settings: &crate::store::Settings, console: &str, rom: &Value,
    progress: &mut (dyn FnMut(u64) -> bool + Send)) -> Result<Result<Installed, super::romm::Missing>, String> {
    let id = rom.get("id").and_then(Value::as_u64).ok_or("RomM gave no id")?;
    let layout = match layout(settings, console, rom)? { Ok(layout) => layout, Err(missing) => return Ok(Err(missing)) };
    let Layout { folder, plan, discs: disc_list, own_list, list_name } = layout;
    log(&format!("install {id}: {} game file(s), {} update/DLC, {} left on the server (manuals and the like), {} disc(s){}",
        plan.game.len(), plan.extras.len(), plan.left, disc_list.len(),
        if list_name.is_some() { ", disc list made here" } else if own_list.is_some() { ", RomM's own disc list" } else if disc_list.len() > 1 { ", numbered discs (no list for this emulator)" } else { "" }));
    log(&format!("install {id}: goes to {}", folder.display()));
    for file in plan.game.iter().chain(plan.extras.iter()) {
        let path = if file.kind() == Kind::Game { folder.join(&file.relative) } else { folder.join(EXTRAS).join(&file.relative) };
        if already_here(&path, file).await {
            progress(file.size.unwrap_or(0));
            continue;
        }
        let label = format!("install {id} file {}", file.id);
        fetch(&file_url(base, id, file), &path, file.size, &file.hashes, &label, progress).await?;
    }
    if let Some(name) = &list_name {
        let text = m3u_text(&disc_list);
        tokio::fs::write(folder.join(name), text).await.map_err(|error| error.to_string())?;
        log(&format!("install {id}: disc list written with {} discs", disc_list.len()));
    }
    let launch = if let Some(name) = &list_name { folder.join(name) }
        else if let Some(own) = &own_list { folder.join(own) }
        else if let Some((_, first)) = disc_list.first() { folder.join(first) }
        else { folder.join(main_file(&plan.game).map(|file| file.relative.clone()).unwrap_or_default()) };
    // Core 4.0.0: an Xbox 360 package is checked before the library is asked for it.
    if console == "xbox360" {
        let file = launch.clone();
        tauri::async_runtime::spawn_blocking(move || xbox360_check(&file)).await.map_err(|error| error.to_string())??;
    }
    // Updates and DLC where the emulator reads them.
    let extras = if plan.extras.is_empty() { Vec::new() } else {
        let profile = crate::emulators::core_romm::profile_for(settings, console);
        let (preset, executable) = profile.map(|(preset, executable)| (preset, PathBuf::from(executable))).unwrap_or_default();
        let (console, folder, extras) = (console.to_string(), folder.clone(), plan.extras.clone());
        tauri::async_runtime::spawn_blocking(move || place_extras(&console, &preset, &executable, &folder, &extras)).await.unwrap_or_default()
    };
    for extra in &extras { log(&format!("install {id}: {} {} {}: {}", extra.kind, if extra.placed { "placed" } else { "waiting" }, extra.file, extra.note)); }
    let marker = Marker { rom: id, console: console.to_string(), files: plan.game.len(), playlist: list_name.clone().or(own_list.map(|path| path.to_string_lossy().into_owned())),
        discs: disc_list.len(), extras: extras.iter().filter_map(|extra| serde_json::to_value(extra).ok()).collect() };
    if let Ok(text) = serde_json::to_string_pretty(&marker) { let _ = tokio::fs::write(folder.join(MARKER), text).await; }
    Ok(Ok(Installed { file: launch, note: extras_line(&extras) }))
}

/// RomM's full record of one game (with its files and hashes).
pub(crate) async fn detail(base: &str, id: u64) -> Result<Value, String> {
    let response = super::romm::client().get(format!("{base}/api/roms/{id}")).header("Authorization", super::romm::authorization()?)
        .timeout(Duration::from_secs(30)).send().await.map_err(|_| "Couldn't reach your RomM server".to_string())?;
    match response.status().as_u16() {
        200..=299 => response.json().await.map_err(|_| "Couldn't read RomM's answer".to_string()),
        401 | 403 => Err("RomM didn't accept the username or password".into()),
        code => Err(format!("RomM answered {code}")),
    }
}

// ——— Manuals (Core 4.0.0, guide slice, board M40Map) ———
// Read only. The install above still leaves manuals on the server; the monitor's Guide page reads one from there.

/// A file is a manual when RomM's category, or its first folder on older RomM, says so.
pub(crate) fn is_manual(file: &RomFile) -> bool {
    let named = file.category.as_deref().map(str::to_ascii_lowercase);
    let folder = file.relative.components().next().filter(|_| file.relative.components().count() > 1)
        .map(|part| part.as_os_str().to_string_lossy().to_ascii_lowercase());
    matches!(named.as_deref().or(folder.as_deref()), Some("manual" | "manuals"))
}

/// The game's manual among its files on the server: a PDF only (never a game file), the biggest when there are several.
pub(crate) fn manual_file(rom: &Value) -> Option<RomFile> {
    files_of(rom).into_iter().filter(|file| is_manual(file) && ext(&file.relative) == "pdf")
        .max_by_key(|file| file.size.unwrap_or(0))
}

/// RomM's own manual (fetched from ScreenScraper into its resources, `path_manual`), as a path under its resources.
pub(crate) fn manual_resource(rom: &Value) -> Option<String> {
    let path = rom.get("path_manual").and_then(Value::as_str)?.trim().replace('\\', "/");
    let path = path.trim_start_matches('/');
    let plain = !path.is_empty() && path.len() <= 400 && path.to_ascii_lowercase().ends_with(".pdf")
        && path.split('/').all(|part| !part.is_empty() && part != "." && part != ".." && !part.contains(':'));
    plain.then(|| path.to_string())
}

/// The address of RomM's own manual (its resources are served under /assets/romm/resources/).
pub(crate) fn manual_resource_url(base: &str, path: &str) -> String {
    const PART: &percent_encoding::AsciiSet = &percent_encoding::NON_ALPHANUMERIC.remove(b'.').remove(b'-').remove(b'_');
    let encoded: Vec<String> = path.split('/').map(|part| percent_encoding::utf8_percent_encode(part, PART).to_string()).collect();
    format!("{base}/assets/romm/resources/{}", encoded.join("/"))
}

/// The disc list and discs Core made for a game folder, from its marker (for the game page and Change disc).
pub(crate) fn marker_near(rom_path: &Path) -> Option<Marker> {
    // N0205 (Core 4.0.0): the marker sits in the game's top folder, which can be a few folders above the file it starts from
    // (a PS3 game's PS3_GAME\USRDIR\EBOOT.BIN, an Xbox 360 package under <title id>\<type>). Looked for up to four up.
    rom_path.ancestors().skip(1).take(4).find_map(|folder| {
        let text = std::fs::read_to_string(folder.join(MARKER)).ok()?;
        serde_json::from_str(&text).ok()
    })
}

#[cfg(test)]
mod tests {
    #[test]
    fn a_single_disc_game_starts_from_its_sheet_and_a_ps3_game_from_its_eboot() {
        let file = |id: u64, relative: &str, size: u64| super::RomFile { id, name: std::path::Path::new(relative).file_name().unwrap().to_string_lossy().into_owned(),
            relative: relative.into(), size: Some(size), hashes: super::Hashes::default(), category: None };
        let cue = [file(1, "Game (Track 1).bin", 600), file(2, "Game (Track 2).bin", 40), file(3, "Game.cue", 1)];
        assert_eq!(super::main_file(&cue).map(|f| f.name.as_str()), Some("Game.cue"));
        let ps3 = [file(1, "PS3_GAME/USRDIR/data.psarc", 9000), file(2, "PS3_GAME/USRDIR/EBOOT.BIN", 30), file(3, "PS3_GAME/ICON0.PNG", 2)];
        assert_eq!(super::main_file(&ps3).map(|f| f.name.as_str()), Some("EBOOT.BIN"));
        let iso = [file(1, "readme.txt", 5), file(2, "Game.iso", 700)];
        assert_eq!(super::main_file(&iso).map(|f| f.name.as_str()), Some("Game.iso"));
    }

    use super::*;
    use serde_json::json;

    fn file(id: u64, relative: &str, category: Option<&str>) -> RomFile {
        RomFile { id, name: Path::new(relative).file_name().unwrap().to_string_lossy().into_owned(), relative: PathBuf::from(relative),
            size: Some(10), hashes: Hashes::default(), category: category.map(str::to_string) }
    }

    #[test]
    fn files_keep_their_folders_and_hashes() {
        let rom = json!({"id": 7, "fs_path": "ps1/roms", "fs_name": "Final Fantasy VII (USA)", "multi": true, "files": [
            {"id": 1, "file_name": "Final Fantasy VII (USA) (Disc 1).cue", "file_path": "ps1/roms/Final Fantasy VII (USA)",
             "full_path": "ps1/roms/Final Fantasy VII (USA)/Final Fantasy VII (USA) (Disc 1).cue", "file_size_bytes": 100,
             "sha1_hash": "A9993E364706816ABA3E25717850C26C9CD0D89D", "crc_hash": "352441c2", "category": null},
            {"id": 2, "file_name": "manual.pdf", "file_path": "ps1/roms/Final Fantasy VII (USA)/manual",
             "full_path": "ps1/roms/Final Fantasy VII (USA)/manual/manual.pdf", "category": "manual"},
            {"id": 3, "file_name": "evil.cue", "full_path": "ps1/roms/Final Fantasy VII (USA)/../evil.cue"},
        ]});
        assert!(is_multi(&rom));
        let files = files_of(&rom);
        assert_eq!(files.len(), 3);
        assert_eq!(files[0].relative, PathBuf::from("Final Fantasy VII (USA) (Disc 1).cue"));
        assert_eq!(files[0].hashes.sha1.as_deref(), Some("a9993e364706816aba3e25717850c26c9cd0d89d"));
        assert_eq!(files[1].relative, PathBuf::from("manual").join("manual.pdf"));
        assert_eq!(files[1].kind(), Kind::Other);
        // A path that climbs out falls back to its plain name, inside the folder.
        assert_eq!(files[2].relative, PathBuf::from("evil.cue"));
        assert!(safe_relative("../x.bin").is_none());
        assert!(safe_relative("C:/x.bin").is_none());
        assert_eq!(safe_relative("PS3_GAME/USRDIR/EBOOT.BIN"), Some(PathBuf::from("PS3_GAME").join("USRDIR").join("EBOOT.BIN")));
    }

    #[test]
    fn updates_and_dlc_are_told_apart_from_the_game() {
        let plan = plan(vec![
            file(1, "Game.nsp", None),
            file(2, "update/Game v1.2.nsp", None),
            file(3, "dlc/Game Pack.nsp", Some("dlc")),
            file(4, "PS3_GAME/USRDIR/EBOOT.BIN", None),
            file(5, "manuals/guide.pdf", None),
            file(6, "Game v2.nsp", Some("update")),
        ]);
        assert_eq!(plan.game.iter().map(|file| file.id).collect::<Vec<_>>(), [1, 4]);
        assert_eq!(plan.extras.iter().map(|file| file.id).collect::<Vec<_>>(), [2, 3, 6]);
        assert_eq!(plan.left, 1);
    }

    #[test]
    fn the_manual_is_read_from_its_own_files_only() {
        let rom = json!({"fs_path": "ps1/roms", "fs_name": "Game (USA)", "files": [
            {"id": 1, "file_name": "Game (USA).cue", "full_path": "ps1/roms/Game (USA)/Game (USA).cue", "category": null},
            {"id": 2, "file_name": "manual.pdf", "full_path": "ps1/roms/Game (USA)/manual/manual.pdf", "category": "manual"},
            {"id": 3, "file_name": "map.pdf", "full_path": "ps1/roms/Game (USA)/manuals/map.pdf", "file_size_bytes": 99},
            {"id": 4, "file_name": "readme.pdf", "full_path": "ps1/roms/Game (USA)/readme.pdf"},
            {"id": 5, "file_name": "manual.txt", "full_path": "ps1/roms/Game (USA)/manual/manual.txt", "category": "manual"}]});
        let manual = manual_file(&rom).unwrap();
        assert_eq!(manual.id, 3); // the biggest PDF in a manual folder; never the game's cue, a loose PDF or a text file
        assert!(manual_file(&json!({"fs_path": "x", "fs_name": "y", "files": [{"id": 1, "file_name": "Game.iso"}]})).is_none());
        // The install still leaves manuals on the server.
        assert_eq!(plan(files_of(&rom)).left, 3);
        assert_eq!(manual_resource(&json!({"path_manual": "roms/12/345/manual/345.pdf"})).as_deref(), Some("roms/12/345/manual/345.pdf"));
        assert!(manual_resource(&json!({"path_manual": "../../etc/passwd.pdf"})).is_none());
        assert!(manual_resource(&json!({"path_manual": "roms/1/game.iso"})).is_none());
        assert_eq!(manual_resource_url("http://romm.local", "roms/12/345/manual/345.pdf"), "http://romm.local/assets/romm/resources/roms/12/345/manual/345.pdf");
    }

    #[test]
    fn disc_numbers_read_every_common_form() {
        assert_eq!(disc_number("Final Fantasy VII (USA) (Disc 2).cue"), Some(2));
        assert_eq!(disc_number("Metal Gear Solid (Disc 1 of 2).chd"), Some(1));
        assert_eq!(disc_number("game_cd2.bin"), Some(2));
        assert_eq!(disc_number("abcd2.bin"), None); // "cd" inside a word isn't a disc
        assert_eq!(disc_number("Game CD2.iso"), Some(2));
        assert_eq!(disc_number("Riven (Disk B).cue"), Some(2));
        assert_eq!(disc_number("Discworld (Europe).cue"), None);
        assert_eq!(disc_number("Disco Elysium.iso"), None);
        assert_eq!(disc_number("Game (USA).cue"), None);
    }

    #[test]
    fn multi_disc_games_get_one_list_in_disc_order() {
        let game = vec![
            file(1, "FF7 (Disc 2).cue", None), file(2, "FF7 (Disc 2).bin", None),
            file(3, "FF7 (Disc 1).cue", None), file(4, "FF7 (Disc 1).bin", None),
            file(5, "FF7 (Disc 3).cue", None), file(6, "FF7 (Disc 3).bin", None),
        ];
        let list = discs(&game);
        assert_eq!(list.iter().map(|(number, _)| *number).collect::<Vec<_>>(), [1, 2, 3]);
        assert_eq!(m3u_text(&list), "FF7 (Disc 1).cue\r\nFF7 (Disc 2).cue\r\nFF7 (Disc 3).cue\r\n");
        assert_eq!(m3u_name("Final Fantasy VII (USA)"), "Final Fantasy VII (USA).m3u");
        // A disc in its own folder keeps the folder in the list.
        let nested = vec![file(1, "Disc 1/game.chd", None), file(2, "Disc 2/game.chd", None)];
        assert_eq!(m3u_text(&discs(&nested)), "Disc 1\\game.chd\r\nDisc 2\\game.chd\r\n");
        // One disc, an unnumbered disc or two disc 1s: no list.
        assert!(discs(&[file(1, "Game (Disc 1).cue", None)]).is_empty());
        assert!(discs(&[file(1, "Game (Disc 1).iso", None), file(2, "Game.iso", None)]).is_empty());
        assert!(discs(&[file(1, "A (Disc 1).iso", None), file(2, "B (Disc 1).iso", None)]).is_empty());
        // A gdi stands for its tracks.
        let gdi = vec![file(1, "Shenmue (Disc 1).gdi", None), file(2, "track01.bin", None), file(3, "Shenmue (Disc 2).gdi", None)];
        assert_eq!(discs(&gdi).len(), 2);
    }

    #[test]
    fn the_probe_names_what_the_library_launches() {
        let ps3 = plan(vec![file(1, "PS3_GAME/USRDIR/EBOOT.BIN", None), file(2, "PS3_GAME/PARAM.SFO", None)]);
        assert_eq!(probe_name(&ps3, None), "EBOOT.BIN");
        let ps2 = plan(vec![file(1, "Game (Disc 2).iso", None), file(2, "Game (Disc 1).iso", None)]);
        assert_eq!(probe_name(&ps2, None), "Game (Disc 1).iso");
        assert_eq!(probe_name(&ps2, Some("Game.m3u")), "Game.m3u");
    }

    #[test]
    fn a_games_on_demand_folder_starts_from_its_package_not_its_biggest_part() {
        // Core 4.0.0 (his 29 Dec note): the package (no extension) beside its .data folder of parts, as RomM keeps it.
        let mut parts = vec![file(1, "4D5307E6/00007000/ABCDEF0123", None)];
        for (id, part) in [(2u64, "Data0000"), (3, "Data0001")] {
            let mut big = file(id, &format!("4D5307E6/00007000/ABCDEF0123.data/{part}"), None);
            big.size = Some(170_000_000);
            parts.push(big);
        }
        let god = plan(parts);
        assert_eq!(probe_name(&god, None), "ABCDEF0123");
        assert_eq!(main_file(&god.game).map(|file| file.id), Some(1));
        // A single arcade package is itself the game; an .iso game is as before.
        assert_eq!(probe_name(&plan(vec![file(1, "4D5307E6/000D0000/5841128F", None)]), None), "5841128F");
        assert_eq!(probe_name(&plan(vec![file(1, "Halo 3 (USA).iso", None), file(2, "readme.txt", None)]), None), "Halo 3 (USA).iso");
    }

    #[test]
    fn an_xbox_360_download_is_checked_like_the_scan_checks_it() {
        let root = std::env::temp_dir().join(format!("core-x360-check-{}-{}", std::process::id(),
            std::time::SystemTime::now().duration_since(std::time::UNIX_EPOCH).unwrap().as_nanos()));
        std::fs::create_dir_all(&root).unwrap();
        let package = |name: &str, kind: u32, parts: u32| {
            let mut bytes = vec![0u8; 0xA000];
            bytes[..4].copy_from_slice(b"CON ");
            bytes[0x344..0x348].copy_from_slice(&kind.to_be_bytes());
            bytes[0x360..0x364].copy_from_slice(&0x4D5307E6u32.to_be_bytes());
            bytes[0x39D..0x3A1].copy_from_slice(&parts.to_be_bytes());
            bytes[0x3A9..0x3AD].copy_from_slice(&1u32.to_be_bytes());
            let path = root.join(name);
            std::fs::write(&path, bytes).unwrap();
            path
        };
        // Games on Demand with both of its parts: a game.
        let god = package("ABCDEF0123", 0x0000_7000, 2);
        std::fs::create_dir(root.join("ABCDEF0123.data")).unwrap();
        std::fs::write(root.join("ABCDEF0123.data").join("Data0000"), [1u8; 16]).unwrap();
        assert!(xbox360_check(&god).is_err(), "one part of two");
        std::fs::write(root.join("ABCDEF0123.data").join("Data0001"), [1u8; 16]).unwrap();
        assert!(xbox360_check(&god).is_ok());
        // DLC (000B0000) is never a game; it stays on disk.
        let dlc = package("0123ABCDEF", 0x000B_0000, 0);
        assert!(xbox360_check(&dlc).is_err() && dlc.is_file());
        // An .iso is the refresh's to read, as today.
        assert!(xbox360_check(&root.join("Halo 3.iso")).is_ok());
        std::fs::remove_dir_all(&root).unwrap();
    }

    #[test]
    fn the_marker_is_found_from_a_file_a_few_folders_down() {
        let root = std::env::temp_dir().join(format!("core-romm-marker-{}-{}", std::process::id(),
            std::time::SystemTime::now().duration_since(std::time::UNIX_EPOCH).unwrap().as_nanos()));
        let game = root.join("Game");
        let deep = game.join("PS3_GAME").join("USRDIR");
        std::fs::create_dir_all(&deep).unwrap();
        std::fs::write(game.join(MARKER), r#"{"rom":7,"console":"ps3","files":3,"playlist":null,"discs":0}"#).unwrap();
        assert_eq!(marker_near(&deep.join("EBOOT.BIN")).map(|marker| marker.rom), Some(7));
        assert_eq!(marker_near(&game.join("game.iso")).map(|marker| marker.rom), Some(7));
        assert!(marker_near(&root.join("Other.iso")).is_none(), "a file beside the game folder isn't the game");
        std::fs::remove_dir_all(&root).unwrap();
    }

    #[test]
    fn crc32_and_resume_rules() {
        let table = crc32_table();
        assert_eq!(format!("{:08x}", crc32_update(&table, 0, b"123456789")), "cbf43926");
        // Two pieces give the same answer as one.
        let half = crc32_update(&table, 0, b"12345");
        assert_eq!(crc32_update(&table, half, b"6789"), crc32_update(&table, 0, b"123456789"));
        assert_eq!(range_from(0, Some(10)), None);
        assert_eq!(range_from(4, Some(10)).as_deref(), Some("bytes=4-"));
        assert_eq!(range_from(10, Some(10)), None);
        assert_eq!(range_from(4, None).as_deref(), Some("bytes=4-"));
        assert!(resumes_at(Some("bytes 4-9/10"), 4));
        assert!(!resumes_at(Some("bytes 0-9/10"), 4));
        assert!(!resumes_at(None, 4));
        assert_eq!(part_of(Path::new("C:/g/Game.iso")), PathBuf::from("C:/g/Game.iso.part"));
    }

    #[test]
    fn hash_checks_match_mismatch_or_say_unchecked() {
        let dir = std::env::temp_dir().join(format!("core-romm-hash-{}", std::process::id()));
        std::fs::create_dir_all(&dir).unwrap();
        let path = dir.join("abc.bin");
        std::fs::write(&path, b"abc").unwrap();
        let run = |hashes: Hashes| tauri::async_runtime::block_on(check(&path, &hashes)).unwrap();
        assert_eq!(run(Hashes { sha1: Some("a9993e364706816aba3e25717850c26c9cd0d89d".into()), ..Default::default() }), Check::Matched);
        assert_eq!(run(Hashes { sha1: Some("0000000000000000000000000000000000000000".into()), ..Default::default() }), Check::Mismatch);
        assert_eq!(run(Hashes { crc: Some("352441c2".into()), ..Default::default() }), Check::Matched);
        assert_eq!(run(Hashes { md5: Some("900150983cd24fb0d6963f7d28e17f72".into()), ..Default::default() }), Check::Unchecked);
        assert_eq!(run(Hashes::default()), Check::Unchecked);
        let _ = std::fs::remove_dir_all(&dir);
    }

    #[test]
    fn packages_and_titles_are_read_from_the_files() {
        let mut header = vec![0u8; 0x400];
        header[..4].copy_from_slice(b"LIVE");
        header[0x344..0x348].copy_from_slice(&0x000B_0000u32.to_be_bytes());
        header[0x360..0x364].copy_from_slice(&0x4D53_07E6u32.to_be_bytes());
        assert_eq!(xbox360_package(&header), Some(("4D5307E6".into(), "000B0000".into())));
        header[..4].copy_from_slice(b"XEX2");
        assert_eq!(xbox360_package(&header), None);
        let meta = "<menu><title_id type=\"hexBinary\" length=\"8\">0005000E101C9500</title_id></menu>";
        assert_eq!(wiiu_title(meta), Some(("0005000e".into(), "101c9500".into())));
        assert_eq!(wiiu_title("<menu></menu>"), None);
    }

    #[test]
    fn the_extras_line_says_what_waits_and_why() {
        let placed = Extra { file: "a".into(), kind: "update", placed: true, note: "In Xenia's content folder".into() };
        let waiting = Extra { file: "b".into(), kind: "dlc", placed: false, note: "Eden installs it from File › Install Files to NAND".into() };
        assert_eq!(extras_line(&[]), None);
        assert_eq!(extras_line(&[placed.clone()]).unwrap(), "1 update or DLC placed for the emulator");
        assert_eq!(extras_line(&[waiting.clone()]).unwrap(), "1 update or DLC waiting. Eden installs it from File › Install Files to NAND");
        assert_eq!(extras_line(&[placed, waiting.clone(), waiting]).unwrap(), "1 update or DLC placed, 2 waiting. Eden installs it from File › Install Files to NAND");
    }
}
