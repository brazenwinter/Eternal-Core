//! Core 3.1.0 (Mark III plan, emulation item 4, "ready to play"): why a game file won't start, said before the emulator
//! is opened and fails on its own. Sources: Joey's Retro Handhelds' file-type and xemu guides (read 23 Dec 2026).
//!
//! - a 3DS game that's still encrypted (Azahar plays decrypted games only): read from the NCSD/NCCH header's NoCrypto flag;
//! - an Xbox disc that isn't in the XISO form xemu reads: a full Redump copy has the game partition after a video
//!   partition (XGD1, XGD2 or XGD3), which is read from where the "MICROSOFT*XBOX*MEDIA" mark sits;
//! - a zip or 7z that the emulator can't open (DuckStation, PCSX2, Dolphin, xemu, Xenia, Cemu, Azahar, Eden, RPCS3);
//! - a DS file whose header doesn't check out (melonDS plays encrypted and decrypted DS games alike, so encryption
//!   itself isn't a reason there).
//!
//! Only the first bytes Core needs are read; nothing is written. Each answer is one line, logged as `[core:play] …`.

use std::io::{Read, Seek, SeekFrom};
use std::path::Path;

/// Emulators that don't open archives: the game has to be unzipped.
const NO_ARCHIVES: [&str; 10] = ["duckstation", "pcsx2", "dolphin", "xemu", "xbased", "xenia", "cemu", "azahar", "eden", "rpcs3"];

const XBOX_MARK: &[u8; 20] = b"MICROSOFT*XBOX*MEDIA";
/// Where the game partition starts in a full Redump copy: XGD1, XGD2, XGD3.
const XBOX_GAME_PARTITIONS: [u64; 3] = [0x1830_0000, 0x0FD9_0000, 0x0208_0000];

fn read_at(file: &mut std::fs::File, offset: u64, length: usize) -> Option<Vec<u8>> {
    let mut bytes = vec![0u8; length];
    file.seek(SeekFrom::Start(offset)).ok()?;
    file.read_exact(&mut bytes).ok()?;
    Some(bytes)
}

/// A 3DS cart image (.3ds/.cci) or a single title (.cxi): whether its first partition is encrypted. None: not readable as one.
pub(crate) fn n3ds_encrypted(mut file: std::fs::File, cart: bool) -> Option<bool> {
    let ncch = if cart {
        let head = read_at(&mut file, 0, 0x200)?;
        if &head[0x100..0x104] != b"NCSD" { return None; }
        u64::from(u32::from_le_bytes(head[0x120..0x124].try_into().ok()?)) * 0x200
    } else { 0 };
    let header = read_at(&mut file, ncch, 0x200)?;
    if &header[0x100..0x104] != b"NCCH" { return None; }
    // NCCH flags: byte 7 bit 2 is NoCrypto.
    Some(header[0x188 + 7] & 0x04 == 0)
}

/// How an Xbox .iso is laid out: "xiso" (what xemu reads), "redump" (a full copy with its video partition), or None.
pub(crate) fn xbox_layout(mut file: std::fs::File) -> Option<&'static str> {
    if read_at(&mut file, 0x10000, 20).is_some_and(|mark| mark == XBOX_MARK) { return Some("xiso"); }
    XBOX_GAME_PARTITIONS.iter().any(|start| read_at(&mut file, start + 0x10000, 20).is_some_and(|mark| mark == XBOX_MARK))
        .then_some("redump")
}

/// CRC-16 (MODBUS form, the DS header's) of some bytes.
pub(crate) fn crc16(bytes: &[u8]) -> u16 {
    let mut crc = 0xFFFFu16;
    for byte in bytes {
        crc ^= u16::from(*byte);
        for _ in 0..8 { crc = if crc & 1 != 0 { (crc >> 1) ^ 0xA001 } else { crc >> 1 }; }
    }
    crc
}

/// Whether a DS file's header checks out (its CRC over the first 0x15E bytes).
pub(crate) fn ds_header_ok(mut file: std::fs::File) -> Option<bool> {
    let header = read_at(&mut file, 0, 0x160)?;
    Some(crc16(&header[..0x15E]) == u16::from_le_bytes([header[0x15E], header[0x15F]]))
}

fn emulator_name(preset: &str) -> &str {
    match preset {
        "duckstation" => "DuckStation", "pcsx2" => "PCSX2", "dolphin" => "Dolphin", "xemu" => "xemu", "xbased" => "xbased", "xenia" => "Xenia",
        "cemu" => "Cemu", "azahar" => "Azahar", "eden" => "Eden", "rpcs3" => "RPCS3", "melonds" => "melonDS", _ => "This emulator",
    }
}

/// Why this file won't start in this emulator, in one line, or None when nothing Core can read stops it.
pub(crate) fn why_not(preset: &str, platform: Option<&str>, rom: &Path) -> Option<String> {
    let ext = rom.extension().map(|ext| ext.to_string_lossy().to_ascii_lowercase()).unwrap_or_default();
    if matches!(ext.as_str(), "zip" | "7z") && NO_ARCHIVES.contains(&preset) {
        return Some(format!("{} can't open a .{ext} file. Unzip it, or keep the game unzipped on your RomM", emulator_name(preset)));
    }
    let open = || std::fs::File::open(rom).ok();
    match (platform, ext.as_str()) {
        (Some("3ds"), "3ds" | "cci" | "cxi") => match open().and_then(|file| n3ds_encrypted(file, ext != "cxi")) {
            Some(true) => Some("This 3DS game is still encrypted, and Azahar plays decrypted games only. A copy decrypted with GodMode9 will start".into()),
            _ => None,
        },
        (Some("xbox"), "iso") => match open().and_then(xbox_layout) {
            Some("xiso") => None,
            // Core 3.3.0: xbased finds the game partition of a full disc copy itself (xbased_game_improvements.rs reads it too).
            Some(_) if preset == "xbased" => None,
            None if preset == "xbased" => Some("This file isn't an Xbox disc xbased can read".into()),
            Some(_) => Some("This Xbox disc is a full Redump copy. xemu needs it as an XISO: extract-xiso makes one, and that copy will start".into()),
            None => Some("This file isn't an Xbox disc xemu can read. xemu needs an XISO".into()),
        },
        (Some("nds"), "nds") => match open().and_then(ds_header_ok) {
            Some(false) => Some("This DS file's header doesn't check out: it may be damaged or not a DS game".into()),
            _ => None,
        },
        _ => None,
    }
}

/// Before a launch (emulators.rs, one call): the reason to stop, logged, or Ok.
pub(crate) fn before_launch(game_id: &str, preset: &str, platform: Option<&str>, rom: &Path) -> Result<(), String> {
    match why_not(preset, platform, rom) {
        Some(reason) => {
            crate::log::info(&format!("[core:play] {game_id} not started in {preset}: {reason}"));
            Err(reason)
        }
        None => Ok(()),
    }
}

#[cfg(test)]
mod tests {
    use super::*;
    use std::io::Write;

    fn temp(name: &str, bytes: &[(u64, &[u8])], length: u64) -> std::path::PathBuf {
        let dir = std::env::temp_dir().join(format!("core-rom-check-{}", std::process::id()));
        std::fs::create_dir_all(&dir).unwrap();
        let path = dir.join(name);
        let mut file = std::fs::File::create(&path).unwrap();
        file.set_len(length).unwrap();
        for (at, data) in bytes { file.seek(SeekFrom::Start(*at)).unwrap(); file.write_all(data).unwrap(); }
        path
    }

    #[test]
    fn zips_are_refused_only_where_the_emulator_cant_open_them() {
        let zip = Path::new("C:/roms/game.zip");
        assert!(why_not("duckstation", Some("psx"), zip).unwrap().starts_with("DuckStation can't open a .zip file"));
        assert!(why_not("retroarch", Some("snes"), zip).is_none());
        assert!(why_not("mame", Some("arcade"), zip).is_none());
    }

    #[test]
    fn encrypted_3ds_games_are_named() {
        let mut ncsd = vec![0u8; 0x200];
        ncsd[0x100..0x104].copy_from_slice(b"NCSD");
        ncsd[0x120..0x124].copy_from_slice(&1u32.to_le_bytes()); // first partition at 0x200
        let mut ncch = vec![0u8; 0x200];
        ncch[0x100..0x104].copy_from_slice(b"NCCH");
        let encrypted = temp("enc.3ds", &[(0, &ncsd), (0x200, &ncch)], 0x400);
        assert!(why_not("azahar", Some("3ds"), &encrypted).unwrap().contains("still encrypted"));
        ncch[0x188 + 7] = 0x04;
        let decrypted = temp("dec.3ds", &[(0, &ncsd), (0x200, &ncch)], 0x400);
        assert!(why_not("azahar", Some("3ds"), &decrypted).is_none());
        let cxi = temp("enc.cxi", &[(0, &ncch)], 0x200);
        assert_eq!(n3ds_encrypted(std::fs::File::open(&cxi).unwrap(), false), Some(false));
    }

    #[test]
    fn xbox_discs_are_told_apart() {
        let xiso = temp("xiso.iso", &[(0x10000, XBOX_MARK)], 0x10100);
        assert_eq!(xbox_layout(std::fs::File::open(&xiso).unwrap()), Some("xiso"));
        assert!(why_not("xemu", Some("xbox"), &xiso).is_none());
        let redump = temp("redump.iso", &[(0x0208_0000 + 0x10000, XBOX_MARK)], 0x0209_0100);
        assert_eq!(xbox_layout(std::fs::File::open(&redump).unwrap()), Some("redump"));
        assert!(why_not("xemu", Some("xbox"), &redump).unwrap().contains("Redump"));
        assert!(why_not("xbased", Some("xbox"), &redump).is_none());
        let other = temp("other.iso", &[], 0x20000);
        assert!(why_not("xemu", Some("xbox"), &other).unwrap().contains("isn't an Xbox disc"));
    }

    #[test]
    fn ds_headers_are_checked() {
        let mut header = vec![0u8; 0x160];
        header[..12].copy_from_slice(b"POKEMON B   ");
        let crc = crc16(&header[..0x15E]);
        header[0x15E..0x160].copy_from_slice(&crc.to_le_bytes());
        let good = temp("good.nds", &[(0, &header)], 0x200);
        assert!(why_not("melonds", Some("nds"), &good).is_none());
        header[0x15E] ^= 0xFF;
        let bad = temp("bad.nds", &[(0, &header)], 0x200);
        assert!(why_not("melonds", Some("nds"), &bad).unwrap().contains("header"));
        assert_eq!(crc16(b"123456789"), 0x4B37);
    }
}
