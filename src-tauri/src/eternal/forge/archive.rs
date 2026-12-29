//! Unpacking a downloaded mod (zip and 7z; Core has no RAR reader, so a RAR says so) into a work folder, and
//! reading what's inside it: a FOMOD installer, a Thunderstore manifest, Bethesda plugins, ROM patches.

use std::io::Read;
use std::path::{Path, PathBuf};

const BROKEN: &str = "The archive is damaged or isn't one Forge can open";

#[derive(PartialEq, Eq, Debug, Clone, Copy)]
pub enum Kind { Zip, SevenZip, Rar, Patch, Plain }

pub fn kind(path: &Path) -> Kind {
    let mut head = [0u8; 8];
    let read = std::fs::File::open(path).and_then(|mut file| file.read(&mut head)).unwrap_or(0);
    let head = &head[..read];
    if head.starts_with(b"PK\x03\x04") || head.starts_with(b"PK\x05\x06") { return Kind::Zip; }
    if head.starts_with(&[0x37, 0x7A, 0xBC, 0xAF, 0x27, 0x1C]) { return Kind::SevenZip; }
    if head.starts_with(b"Rar!") { return Kind::Rar; }
    let ext = path.extension().and_then(|ext| ext.to_str()).unwrap_or("").to_lowercase();
    if head.starts_with(b"PATCH") || head.starts_with(b"BPS1") || head.starts_with(b"UPS1") || head.starts_with(&[0xD6, 0xC3, 0xC4])
        || matches!(ext.as_str(), "ips" | "bps" | "ups" | "xdelta" | "vcdiff") { return Kind::Patch; }
    Kind::Plain
}

fn safe_member(path: &Path) -> bool {
    path.components().all(|part| matches!(part, std::path::Component::Normal(_)))
}

/// Core 3.4.0 (code check notes N0080, N1283): what the archive's files add up to once unpacked, from its index, so the
/// room for them is checked before unpacking. None when it can't be read (unpacking then says why).
pub fn unpacked_size(archive: &Path) -> Option<u64> {
    match kind(archive) {
        Kind::Zip => {
            let mut zip = zip::ZipArchive::new(std::fs::File::open(archive).ok()?).ok()?;
            let mut total = 0u64;
            for index in 0..zip.len().min(200_000) { total = total.saturating_add(zip.by_index(index).ok()?.size()); }
            Some(total)
        }
        Kind::SevenZip => {
            let file = std::fs::File::open(archive).ok()?;
            let reader = sevenz_rust2::ArchiveReader::new_with_memory_limit(file, sevenz_rust2::Password::empty(), 2 * 1024 * 1024).ok()?;
            Some(reader.archive().files.iter().map(|entry| entry.size()).fold(0u64, u64::saturating_add))
        }
        _ => std::fs::metadata(archive).ok().map(|meta| meta.len()),
    }
}

/// A write that failed because the drive is full, told apart from a damaged archive (notes N0080).
fn write_error(error: &std::io::Error) -> String {
    match error.raw_os_error() {
        Some(112) | Some(39) => "The game's drive filled up while unpacking. Free some space and try again.".into(),
        _ => BROKEN.into(),
    }
}

/// Unpacks into `into` (created). A single file that isn't an archive is copied in as it is.
pub fn unpack(archive: &Path, into: &Path, name_hint: &str) -> Result<(), String> {
    std::fs::create_dir_all(into).map_err(|error| error.to_string())?;
    let mut budget: u64 = 512 * 1024 * 1024 * 1024;
    match kind(archive) {
        Kind::Zip => {
            let mut zip = zip::ZipArchive::new(std::fs::File::open(archive).map_err(|_| BROKEN)?).map_err(|_| BROKEN)?;
            if zip.len() > 200_000 { return Err(BROKEN.into()); }
            for index in 0..zip.len() {
                let mut entry = zip.by_index(index).map_err(|_| BROKEN)?;
                if entry.is_dir() || entry.is_symlink() { continue; }
                let Some(path) = entry.enclosed_name() else { return Err(BROKEN.into()) };
                budget = budget.checked_sub(entry.size()).ok_or(BROKEN)?;
                let target = into.join(&path);
                if let Some(parent) = target.parent() { std::fs::create_dir_all(parent).map_err(|error| error.to_string())?; }
                let mut file = std::fs::File::create(&target).map_err(|error| error.to_string())?;
                std::io::copy(&mut entry, &mut file).map_err(|error| write_error(&error))?;
            }
            Ok(())
        }
        Kind::SevenZip => {
            let file = std::fs::File::open(archive).map_err(|_| BROKEN)?;
            let mut reader = sevenz_rust2::ArchiveReader::new_with_memory_limit(file, sevenz_rust2::Password::empty(), 2 * 1024 * 1024).map_err(|_| BROKEN)?;
            reader.set_thread_count(2);
            let files = &reader.archive().files;
            if files.len() > 200_000 || files.iter().try_fold(budget, |left, entry| left.checked_sub(entry.size())).is_none() { return Err(BROKEN.into()); }
            let into = into.to_path_buf();
            reader.for_each_entries(|entry, input| {
                let path = PathBuf::from(entry.name().replace('\\', "/"));
                if entry.is_directory() || entry.is_anti_item() { return Ok(true); }
                if !safe_member(&path) { return Err(std::io::Error::other(BROKEN).into()); }
                let target = into.join(&path);
                if let Some(parent) = target.parent() { std::fs::create_dir_all(parent)?; }
                let mut file = std::fs::File::create(&target)?;
                std::io::copy(input, &mut file)?;
                Ok(true)
            }).map_err(|_| BROKEN.to_owned())
        }
        Kind::Rar => Err("It's a RAR archive, which Forge can't open. Most mod pages offer a zip or 7z too.".into()),
        Kind::Patch | Kind::Plain => {
            let name = super::places::safe_name(name_hint);
            let name = if name.contains('.') { name } else { archive.file_name().map(|n| n.to_string_lossy().into_owned()).unwrap_or(name) };
            std::fs::copy(archive, into.join(name)).map(|_| ()).map_err(|error| error.to_string())
        }
    }
}

/// When everything in a folder sits inside one folder (a wrapper), that folder.
pub fn unwrap_single(dir: &Path) -> PathBuf {
    let mut current = dir.to_path_buf();
    for _ in 0..4 {
        let entries: Vec<_> = std::fs::read_dir(&current).into_iter().flatten().flatten().collect();
        let only_dir = entries.len() == 1 && entries[0].file_type().is_ok_and(|kind| kind.is_dir());
        if !only_dir { break; }
        let name = entries[0].file_name().to_string_lossy().to_lowercase();
        // These names are meaningful to games; never unwrap them.
        if ["data", "bepinex", "archive", "r6", "bin", "red4ext", "mods", "plugins", "fomod", "content", "paks", "riivolution"].contains(&name.as_str()) { break; }
        current = entries[0].path();
    }
    current
}

/// A folder (any depth, the shallowest) named `name`, case-insensitive.
pub fn find_folder(dir: &Path, name: &str) -> Option<PathBuf> {
    let mut queue = std::collections::VecDeque::from([(dir.to_path_buf(), 0)]);
    while let Some((folder, depth)) = queue.pop_front() {
        for entry in std::fs::read_dir(&folder).into_iter().flatten().flatten() {
            if !entry.file_type().is_ok_and(|kind| kind.is_dir()) { continue; }
            if entry.file_name().to_string_lossy().eq_ignore_ascii_case(name) { return Some(entry.path()); }
            if depth < 4 { queue.push_back((entry.path(), depth + 1)); }
        }
    }
    None
}

/// A file (any depth, the shallowest) named `name`, case-insensitive.
pub fn find_file(dir: &Path, name: &str) -> Option<PathBuf> {
    let mut queue = std::collections::VecDeque::from([(dir.to_path_buf(), 0)]);
    while let Some((folder, depth)) = queue.pop_front() {
        for entry in std::fs::read_dir(&folder).into_iter().flatten().flatten() {
            let is_dir = entry.file_type().is_ok_and(|kind| kind.is_dir());
            if !is_dir && entry.file_name().to_string_lossy().eq_ignore_ascii_case(name) { return Some(entry.path()); }
            if is_dir && depth < 5 { queue.push_back((entry.path(), depth + 1)); }
        }
    }
    None
}
