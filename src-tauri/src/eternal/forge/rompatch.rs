//! ROM patching (spec, "Emulator and ROM mods"): IPS, BPS, UPS and xdelta (VCDIFF). BPS and UPS carry the
//! checksum of the ROM they want; for IPS and xdelta the mod page's checksum is used, and Forge warns when there's
//! none. The patched copy is written beside nothing of the player's: %LOCALAPPDATA%\Core\Forge\patched.

use std::fs::File;
use std::io::{Read, Seek, SeekFrom, Write};
use std::path::Path;

#[derive(Debug, Clone, Copy, PartialEq, Eq)]
pub enum Format { Ips, Bps, Ups, Xdelta }

pub fn format_of(path: &Path) -> Option<Format> {
    let mut head = [0u8; 5];
    let read = File::open(path).and_then(|mut file| file.read(&mut head)).unwrap_or(0);
    let head = &head[..read];
    if head.starts_with(b"PATCH") { return Some(Format::Ips); }
    if head.starts_with(b"BPS1") { return Some(Format::Bps); }
    if head.starts_with(b"UPS1") { return Some(Format::Ups); }
    if head.starts_with(&[0xD6, 0xC3, 0xC4]) { return Some(Format::Xdelta); }
    None
}

pub fn name(format: Format) -> &'static str { match format { Format::Ips => "IPS", Format::Bps => "BPS", Format::Ups => "UPS", Format::Xdelta => "xdelta" } }

pub fn crc32(bytes: &[u8]) -> u32 { let mut crc = flate2::Crc::new(); crc.update(bytes); crc.sum() }

/// CRC32 of a file, read in pieces.
pub fn crc32_file(path: &Path) -> Result<u32, String> {
    let mut file = File::open(path).map_err(|error| error.to_string())?;
    let mut crc = flate2::Crc::new();
    let mut buffer = vec![0u8; 1 << 20];
    loop {
        let read = file.read(&mut buffer).map_err(|error| error.to_string())?;
        if read == 0 { break; }
        crc.update(&buffer[..read]);
    }
    Ok(crc.sum())
}

/// The checksum of the ROM a patch wants, when its format carries one.
pub fn wanted_crc(patch: &Path) -> Option<u32> {
    let format = format_of(patch)?;
    if !matches!(format, Format::Bps | Format::Ups) { return None; }
    let bytes = std::fs::read(patch).ok()?;
    if bytes.len() < 12 { return None; }
    let at = bytes.len() - 12;
    Some(u32::from_le_bytes([bytes[at], bytes[at + 1], bytes[at + 2], bytes[at + 3]]))
}

const MAX_IN_MEMORY: u64 = 1536 * 1024 * 1024;
const DAMAGED: &str = "The patch is damaged or isn't for this format";

fn beat_number(patch: &[u8], at: &mut usize) -> Result<u64, String> {
    let (mut data, mut shift) = (0u64, 1u64);
    loop {
        let byte = *patch.get(*at).ok_or(DAMAGED)?;
        *at += 1;
        data = data.checked_add(u64::from(byte & 0x7f).checked_mul(shift).ok_or(DAMAGED)?).ok_or(DAMAGED)?;
        if byte & 0x80 != 0 { break; }
        shift = shift.checked_shl(7).ok_or(DAMAGED)?;
        data = data.checked_add(shift).ok_or(DAMAGED)?;
    }
    Ok(data)
}

fn ips(source: &[u8], patch: &[u8]) -> Result<Vec<u8>, String> {
    let mut out = source.to_vec();
    let mut at = 5;
    loop {
        let record = patch.get(at..at + 3).ok_or(DAMAGED)?;
        if record == b"EOF" {
            at += 3;
            if let Some(size) = patch.get(at..at + 3) { out.truncate(((size[0] as usize) << 16) | ((size[1] as usize) << 8) | size[2] as usize); }
            return Ok(out);
        }
        let offset = ((record[0] as usize) << 16) | ((record[1] as usize) << 8) | record[2] as usize;
        at += 3;
        let size = patch.get(at..at + 2).map(|b| ((b[0] as usize) << 8) | b[1] as usize).ok_or(DAMAGED)?;
        at += 2;
        if size == 0 {
            let run = patch.get(at..at + 3).ok_or(DAMAGED)?;
            let length = ((run[0] as usize) << 8) | run[1] as usize;
            if out.len() < offset + length { out.resize(offset + length, 0); }
            out[offset..offset + length].iter_mut().for_each(|byte| *byte = run[2]);
            at += 3;
        } else {
            let data = patch.get(at..at + size).ok_or(DAMAGED)?;
            if out.len() < offset + size { out.resize(offset + size, 0); }
            out[offset..offset + size].copy_from_slice(data);
            at += size;
        }
    }
}

fn ups(source: &[u8], patch: &[u8]) -> Result<Vec<u8>, String> {
    if patch.len() < 16 { return Err(DAMAGED.into()); }
    let mut at = 4;
    let input = beat_number(patch, &mut at)? as usize;
    let output = beat_number(patch, &mut at)? as usize;
    if input != source.len() { return Err("This patch is for a ROM of another size".into()); }
    let mut out = source.to_vec();
    out.resize(output, 0);
    let end = patch.len() - 12;
    let mut position = 0usize;
    while at < end {
        position = position.checked_add(beat_number(patch, &mut at)? as usize).ok_or(DAMAGED)?;
        loop {
            let byte = *patch.get(at).ok_or(DAMAGED)?;
            at += 1;
            if position < out.len() { out[position] ^= byte; }
            position += 1;
            if byte == 0 { break; }
        }
    }
    let target_crc = u32::from_le_bytes([patch[end + 4], patch[end + 5], patch[end + 6], patch[end + 7]]);
    if crc32(&out) != target_crc { return Err("The patched ROM didn't come out right (its checksum is wrong)".into()); }
    Ok(out)
}

fn bps(source: &[u8], patch: &[u8]) -> Result<Vec<u8>, String> {
    if patch.len() < 16 { return Err(DAMAGED.into()); }
    let mut at = 4;
    let source_size = beat_number(patch, &mut at)? as usize;
    let target_size = beat_number(patch, &mut at)? as usize;
    let metadata = beat_number(patch, &mut at)? as usize;
    at = at.checked_add(metadata).ok_or(DAMAGED)?;
    if source_size != source.len() { return Err("This patch is for a ROM of another size".into()); }
    if target_size as u64 > MAX_IN_MEMORY { return Err("That patch makes a file too large to patch here".into()); }
    let mut out: Vec<u8> = Vec::with_capacity(target_size);
    let end = patch.len() - 12;
    let (mut source_rel, mut target_rel) = (0i64, 0i64);
    while at < end {
        let data = beat_number(patch, &mut at)?;
        let length = (data >> 2) as usize + 1;
        match data & 3 {
            0 => { let start = out.len(); out.extend_from_slice(source.get(start..start + length).ok_or(DAMAGED)?); }
            1 => { out.extend_from_slice(patch.get(at..at + length).ok_or(DAMAGED)?); at += length; }
            2 => {
                let offset = beat_number(patch, &mut at)?;
                source_rel += if offset & 1 == 1 { -((offset >> 1) as i64) } else { (offset >> 1) as i64 };
                let start = usize::try_from(source_rel).map_err(|_| DAMAGED)?;
                out.extend_from_slice(source.get(start..start + length).ok_or(DAMAGED)?);
                source_rel += length as i64;
            }
            _ => {
                let offset = beat_number(patch, &mut at)?;
                target_rel += if offset & 1 == 1 { -((offset >> 1) as i64) } else { (offset >> 1) as i64 };
                for _ in 0..length {
                    let index = usize::try_from(target_rel).map_err(|_| DAMAGED)?;
                    let byte = *out.get(index).ok_or(DAMAGED)?;
                    out.push(byte);
                    target_rel += 1;
                }
            }
        }
        if out.len() > target_size { return Err(DAMAGED.into()); }
    }
    let target_crc = u32::from_le_bytes([patch[end + 4], patch[end + 5], patch[end + 6], patch[end + 7]]);
    if out.len() != target_size || crc32(&out) != target_crc { return Err("The patched ROM didn't come out right (its checksum is wrong)".into()); }
    Ok(out)
}

// ——— VCDIFF (xdelta) ———

#[derive(Clone, Copy)]
struct Op { kind: u8, size: u64, mode: u8 }
const NOOP: u8 = 0;
const ADD: u8 = 1;
const RUN: u8 = 2;
const COPY: u8 = 3;

/// RFC 3284's default code table.
fn code_table() -> Vec<(Op, Op)> {
    let none = Op { kind: NOOP, size: 0, mode: 0 };
    let mut table = Vec::with_capacity(256);
    table.push((Op { kind: RUN, size: 0, mode: 0 }, none));
    for size in 0..=17 { table.push((Op { kind: ADD, size, mode: 0 }, none)); }
    for mode in 0..9u8 {
        table.push((Op { kind: COPY, size: 0, mode }, none));
        for size in 4..=18 { table.push((Op { kind: COPY, size, mode }, none)); }
    }
    for mode in 0..6u8 { for add in 1..=4 { for copy in 4..=6 { table.push((Op { kind: ADD, size: add, mode: 0 }, Op { kind: COPY, size: copy, mode })); } } }
    for mode in 6..9u8 { for add in 1..=4 { table.push((Op { kind: ADD, size: add, mode: 0 }, Op { kind: COPY, size: 4, mode })); } }
    for mode in 0..9u8 { table.push((Op { kind: COPY, size: 4, mode }, Op { kind: ADD, size: 1, mode: 0 })); }
    table
}

fn vc_number(bytes: &[u8], at: &mut usize) -> Result<u64, String> {
    let mut value = 0u64;
    for _ in 0..10 {
        let byte = *bytes.get(*at).ok_or(DAMAGED)?;
        *at += 1;
        value = (value << 7) | u64::from(byte & 0x7f);
        if byte & 0x80 == 0 { return Ok(value); }
    }
    Err(DAMAGED.into())
}

struct Cache { near: [u64; 4], next: usize, same: Vec<u64> }
impl Cache {
    fn new() -> Self { Cache { near: [0; 4], next: 0, same: vec![0; 3 * 256] } }
    fn decode(&mut self, here: u64, mode: u8, addresses: &[u8], at: &mut usize) -> Result<u64, String> {
        let address = match mode {
            0 => vc_number(addresses, at)?,
            1 => here.checked_sub(vc_number(addresses, at)?).ok_or(DAMAGED)?,
            2..=5 => self.near[(mode - 2) as usize].checked_add(vc_number(addresses, at)?).ok_or(DAMAGED)?,
            _ => {
                let slot = (mode - 6) as usize * 256 + *addresses.get(*at).ok_or(DAMAGED)? as usize;
                *at += 1;
                *self.same.get(slot).ok_or(DAMAGED)?
            }
        };
        self.near[self.next] = address;
        self.next = (self.next + 1) % 4;
        let index = (address % (3 * 256)) as usize;
        self.same[index] = address;
        Ok(address)
    }
}

fn read_at(file: &mut File, position: u64, length: usize) -> Result<Vec<u8>, String> {
    let mut buffer = vec![0u8; length];
    file.seek(SeekFrom::Start(position)).map_err(|error| error.to_string())?;
    file.read_exact(&mut buffer).map_err(|_| "The patch wants more of the ROM than there is: it's probably for another version")?;
    Ok(buffer)
}

fn xdelta(source_path: &Path, patch: &[u8], out_path: &Path) -> Result<(), String> {
    if patch.len() < 5 || patch[3] != 0 { return Err(DAMAGED.into()); }
    let indicator = patch[4];
    let mut at = 5;
    if indicator & 0x01 != 0 { return Err("This xdelta patch uses extra compression Forge can't read".into()); }
    if indicator & 0x02 != 0 { return Err("This xdelta patch uses its own code table, which Forge can't read".into()); }
    if indicator & 0x04 != 0 { let length = vc_number(patch, &mut at)? as usize; at = at.checked_add(length).ok_or(DAMAGED)?; }
    let table = code_table();
    let mut source = File::open(source_path).map_err(|error| error.to_string())?;
    let mut out = std::fs::OpenOptions::new().create(true).truncate(true).read(true).write(true).open(out_path).map_err(|error| error.to_string())?;
    let mut written = 0u64;
    while at < patch.len() {
        let window = patch[at];
        at += 1;
        let (mut segment, mut segment_from_target) = (Vec::new(), false);
        if window & 0x03 != 0 {
            let length = vc_number(patch, &mut at)?;
            let position = vc_number(patch, &mut at)?;
            if length > 256 * 1024 * 1024 { return Err(DAMAGED.into()); }
            if window & 0x01 != 0 { segment = read_at(&mut source, position, length as usize)?; }
            else { out.flush().map_err(|error| error.to_string())?; segment = read_at(&mut out, position, length as usize)?; segment_from_target = true; }
        }
        let _ = segment_from_target;
        let _delta_length = vc_number(patch, &mut at)?;
        let target_length = vc_number(patch, &mut at)? as usize;
        if target_length > 256 * 1024 * 1024 { return Err(DAMAGED.into()); }
        let delta_indicator = *patch.get(at).ok_or(DAMAGED)?;
        at += 1;
        if delta_indicator != 0 { return Err("This xdelta patch uses extra compression Forge can't read".into()); }
        let data_length = vc_number(patch, &mut at)? as usize;
        let inst_length = vc_number(patch, &mut at)? as usize;
        let addr_length = vc_number(patch, &mut at)? as usize;
        let checksum = if window & 0x04 != 0 { let sum = patch.get(at..at + 4).ok_or(DAMAGED)?; at += 4; Some(u32::from_be_bytes([sum[0], sum[1], sum[2], sum[3]])) } else { None };
        let data = patch.get(at..at + data_length).ok_or(DAMAGED)?; at += data_length;
        let instructions = patch.get(at..at + inst_length).ok_or(DAMAGED)?; at += inst_length;
        let addresses = patch.get(at..at + addr_length).ok_or(DAMAGED)?; at += addr_length;
        let mut target: Vec<u8> = Vec::with_capacity(target_length);
        let (mut data_at, mut inst_at, mut addr_at) = (0usize, 0usize, 0usize);
        let mut cache = Cache::new();
        let segment_length = segment.len() as u64;
        while inst_at < instructions.len() {
            let (first, second) = table[instructions[inst_at] as usize];
            inst_at += 1;
            for op in [first, second] {
                if op.kind == NOOP { continue; }
                let size = if op.size == 0 { vc_number(instructions, &mut inst_at)? as usize } else { op.size as usize };
                match op.kind {
                    ADD => { target.extend_from_slice(data.get(data_at..data_at + size).ok_or(DAMAGED)?); data_at += size; }
                    RUN => { let byte = *data.get(data_at).ok_or(DAMAGED)?; data_at += 1; target.extend(std::iter::repeat(byte).take(size)); }
                    _ => {
                        let here = segment_length + target.len() as u64;
                        let address = cache.decode(here, op.mode, addresses, &mut addr_at)?;
                        for offset in 0..size as u64 {
                            let from = address + offset;
                            let byte = if from < segment_length { segment[from as usize] }
                                else { *target.get((from - segment_length) as usize).ok_or(DAMAGED)? };
                            target.push(byte);
                        }
                    }
                }
                if target.len() > target_length { return Err(DAMAGED.into()); }
            }
        }
        if target.len() != target_length { return Err(DAMAGED.into()); }
        if let Some(expected) = checksum {
            // Adler-32 over the window, as xdelta writes it.
            let (mut a, mut b) = (1u32, 0u32);
            for byte in &target { a = (a + u32::from(*byte)) % 65521; b = (b + a) % 65521; }
            if (b << 16) | a != expected { return Err("The patch doesn't fit this ROM: it's probably for another version".into()); }
        }
        out.seek(SeekFrom::Start(written)).map_err(|error| error.to_string())?;
        out.write_all(&target).map_err(|error| error.to_string())?;
        written += target.len() as u64;
    }
    out.flush().map_err(|error| error.to_string())
}

/// Applies a patch to a ROM, writing `out`. `crc_from_page`: the checksum the mod page gives for IPS and xdelta.
/// Returns whether the ROM's checksum was checked against the patch (false: no checksum to check against).
pub fn apply(rom: &Path, patch: &Path, out: &Path, crc_from_page: Option<&str>) -> Result<bool, String> {
    let format = format_of(patch).ok_or("That isn't a patch Forge knows (IPS, BPS, UPS or xdelta)")?;
    let mut checked = false;
    if let Some(wanted) = wanted_crc(patch) {
        if crc32_file(rom)? != wanted { return Err(format!("Your ROM isn't the one this patch wants (it wants checksum {wanted:08X}).")); }
        checked = true;
    } else if let Some(page) = crc_from_page.map(|text| text.trim().trim_start_matches("0x").to_uppercase()).filter(|text| text.len() == 8) {
        let actual = format!("{:08X}", crc32_file(rom)?);
        if actual != page { return Err(format!("Your ROM isn't the one this patch wants (it wants checksum {page}, yours is {actual}).")); }
        checked = true;
    }
    if let Some(parent) = out.parent() { std::fs::create_dir_all(parent).map_err(|error| error.to_string())?; }
    let temporary = out.with_extension("core-part");
    match format {
        Format::Xdelta => {
            let bytes = std::fs::read(patch).map_err(|error| error.to_string())?;
            if let Err(error) = xdelta(rom, &bytes, &temporary) { let _ = std::fs::remove_file(&temporary); return Err(error); }
        }
        _ => {
            if std::fs::metadata(rom).map(|meta| meta.len()).unwrap_or(0) > MAX_IN_MEMORY { return Err("That ROM is too large for this kind of patch".into()); }
            let source = std::fs::read(rom).map_err(|error| error.to_string())?;
            let bytes = std::fs::read(patch).map_err(|error| error.to_string())?;
            let result = match format { Format::Ips => ips(&source, &bytes)?, Format::Bps => bps(&source, &bytes)?, _ => ups(&source, &bytes)? };
            std::fs::write(&temporary, result).map_err(|error| error.to_string())?;
        }
    }
    std::fs::rename(&temporary, out).map_err(|error| error.to_string())?;
    Ok(checked)
}

#[cfg(test)]
mod tests {
    use super::*;
    #[test]
    fn default_code_table_has_256_entries() { assert_eq!(code_table().len(), 256); }
    #[test]
    fn ips_writes_records_and_runs() {
        let patch = [b"PATCH".as_slice(), &[0, 0, 1, 0, 2, 9, 9], &[0, 0, 4, 0, 0, 0, 3, 7], b"EOF"].concat();
        assert_eq!(ips(&[0; 4], &patch).unwrap(), vec![0, 9, 9, 0, 7, 7, 7]);
    }
}
