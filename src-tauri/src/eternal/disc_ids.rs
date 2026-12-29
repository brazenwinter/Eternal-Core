//! Core 3.5.0 (his 3.4.0 tour item 29, "still not finding texture pack codes and patches"): GameCube and Wii games in two
//! more file types give their disc ID, so packs, codes and patches can be matched to them. Before, a .ciso or .gcz file
//! came back "couldn't read this game's ID" (rom_signatures.rs read plain images, WBFS, WIA and RVZ only).
//! - CISO: "CISO", the block size and a block map; the first block (the disc header) sits at 0x8000 as it is on the disc.
//! - GCZ (Dolphin's compressed format): a 32-byte header (0xB10BC001), a table of block offsets, a table of hashes, then
//!   the blocks; the first block is zlib-compressed unless its offset has the top bit set.
//! Only the first 32 bytes of the disc are read; nothing is written.

use std::fs::File;
use std::io::{Read, Seek, SeekFrom};
use std::path::Path;

const GCZ_MAGIC: u32 = 0xB10B_C001;
/// The most a first block may hold here (Dolphin writes 16 to 32 KiB blocks).
const MAX_BLOCK: u64 = 4 << 20;

fn read_at(file: &mut File, offset: u64, bytes: &mut [u8]) -> Option<()> {
    file.seek(SeekFrom::Start(offset)).ok()?;
    file.read_exact(bytes).ok()
}

fn u32_le(bytes: &[u8]) -> u32 { u32::from_le_bytes(bytes[..4].try_into().unwrap_or_default()) }
fn u64_le(bytes: &[u8]) -> u64 { u64::from_le_bytes(bytes[..8].try_into().unwrap_or_default()) }

/// The first 32 bytes of the disc inside a .ciso or .gcz file, or None when the file isn't one Core can read.
pub fn dolphin_disc_head(path: &Path, extension: &str) -> Option<[u8; 32]> {
    let mut file = File::open(path).ok()?;
    match extension {
        "ciso" => ciso_head(&mut file),
        "gcz" => gcz_head(&mut file),
        _ => None,
    }
}

fn ciso_head(file: &mut File) -> Option<[u8; 32]> {
    let mut header = [0u8; 9];
    read_at(file, 0, &mut header)?;
    if &header[..4] != b"CISO" || u32_le(&header[4..8]) == 0 || header[8] != 1 { return None; }
    let mut head = [0u8; 32];
    read_at(file, 0x8000, &mut head)?;
    Some(head)
}

fn gcz_head(file: &mut File) -> Option<[u8; 32]> {
    let mut header = [0u8; 32];
    read_at(file, 0, &mut header)?;
    if u32_le(&header[0..4]) != GCZ_MAGIC { return None; }
    let compressed_size = u64_le(&header[8..16]);
    let blocks = u32_le(&header[28..32]) as u64;
    if blocks == 0 || blocks > (1 << 24) { return None; }
    let mut pointers = [0u8; 16];
    let both = if blocks > 1 { 16 } else { 8 };
    read_at(file, 32, &mut pointers[..both])?;
    let first = u64_le(&pointers[0..8]);
    let raw = first & (1 << 63) != 0;
    let start = first & !(1 << 63);
    let end = if blocks > 1 { u64_le(&pointers[8..16]) & !(1 << 63) } else { compressed_size };
    let data = 32 + blocks * 8 + blocks * 4;
    let size = end.checked_sub(start)?;
    if size == 0 || size > MAX_BLOCK { return None; }
    let mut block = vec![0u8; size as usize];
    read_at(file, data + start, &mut block)?;
    let mut head = [0u8; 32];
    if raw {
        if block.len() < 32 { return None; }
        head.copy_from_slice(&block[..32]);
    } else {
        flate2::read::ZlibDecoder::new(&block[..]).read_exact(&mut head).ok()?;
    }
    Some(head)
}

#[cfg(test)]
mod tests {
    use super::*;
    use std::io::Write;

    fn gc_header() -> [u8; 32] {
        let mut head = [0u8; 32];
        head[..6].copy_from_slice(b"GALE01");
        head[0x1c..0x20].copy_from_slice(&[0xc2, 0x33, 0x9f, 0x3d]);
        head
    }

    fn temp(name: &str, bytes: &[u8]) -> std::path::PathBuf {
        let path = std::env::temp_dir().join(format!("core-disc-{}-{name}", std::process::id()));
        std::fs::write(&path, bytes).unwrap();
        path
    }

    #[test]
    fn a_ciso_gives_the_disc_header_from_its_first_block() {
        let mut bytes = vec![0u8; 0x8000 + 64];
        bytes[..4].copy_from_slice(b"CISO");
        bytes[4..8].copy_from_slice(&(2u32 << 20).to_le_bytes());
        bytes[8] = 1;
        bytes[0x8000..0x8020].copy_from_slice(&gc_header());
        let path = temp("a.ciso", &bytes);
        assert_eq!(dolphin_disc_head(&path, "ciso").map(|head| head[..6].to_vec()), Some(b"GALE01".to_vec()));
        assert!(dolphin_disc_head(&path, "gcz").is_none(), "the wrong reader refuses it");
        let _ = std::fs::remove_file(path);
    }

    #[test]
    fn a_gcz_gives_the_disc_header_compressed_or_stored() {
        let block = { let mut block = gc_header().to_vec(); block.resize(16 * 1024, 0); block };
        let compressed = {
            let mut encoder = flate2::write::ZlibEncoder::new(Vec::new(), flate2::Compression::default());
            encoder.write_all(&block).unwrap();
            encoder.finish().unwrap()
        };
        let build = |payload: &[u8], raw: bool| {
            let mut bytes = Vec::new();
            bytes.extend_from_slice(&GCZ_MAGIC.to_le_bytes());
            bytes.extend_from_slice(&0u32.to_le_bytes());
            bytes.extend_from_slice(&(payload.len() as u64).to_le_bytes());
            bytes.extend_from_slice(&(block.len() as u64).to_le_bytes());
            bytes.extend_from_slice(&(block.len() as u32).to_le_bytes());
            bytes.extend_from_slice(&1u32.to_le_bytes());
            bytes.extend_from_slice(&(if raw { 1u64 << 63 } else { 0 }).to_le_bytes());
            bytes.extend_from_slice(&0u32.to_le_bytes());
            bytes.extend_from_slice(payload);
            bytes
        };
        let zipped = temp("z.gcz", &build(&compressed, false));
        assert_eq!(dolphin_disc_head(&zipped, "gcz").map(|head| head[..6].to_vec()), Some(b"GALE01".to_vec()));
        let stored = temp("s.gcz", &build(&block, true));
        assert_eq!(dolphin_disc_head(&stored, "gcz").map(|head| head[..6].to_vec()), Some(b"GALE01".to_vec()));
        let junk = temp("j.gcz", b"not a gcz file at all, just some words to fill it up....");
        assert!(dolphin_disc_head(&junk, "gcz").is_none());
        for path in [zipped, stored, junk] { let _ = std::fs::remove_file(path); }
    }
}
