//! Core 3.3.0: xemu's four files, for an original Xbox that still plays with xemu (Aster's own check left with xemu; new
//! setups get xbased, which needs none). `gaps()`: which of the three it can't start without isn't there, so a console never
//! reads Ready when it can't start (readiness.rs). `bring()`: the move from EmuDeck copies all four into Core's copy and
//! names them in its settings (emu_move.rs). Nothing is downloaded.

use std::path::{Path, PathBuf};
use toml_edit::DocumentMut;

/// xemu.toml's keys in `[sys.files]`, and what each file is. The EEPROM comes last: xemu makes one itself, but the saves on
/// a hard disk belong to the EEPROM it was used with.
pub const NEEDED: [(&str, &str); 3] = [("bootrom_path", "the Xbox boot ROM (mcpx_1.0.bin)"),
    ("flashrom_path", "the Xbox BIOS (Complex_4627.bin)"), ("hdd_path", "the Xbox hard disk (xbox_hdd.qcow2)")];
const EEPROM: &str = "eeprom_path";

/// The settings this xemu reads: the ones its options name, beside it when portable, else in AppData.
fn settings(program: &Path, args: &[String]) -> Option<PathBuf> {
    let base = program.parent()?;
    if let Some(at) = args.iter().position(|arg| arg == "-config_path") { return args.get(at + 1).map(|path| base.join(path)); }
    let portable = base.join("xemu.toml");
    if portable.is_file() { return Some(portable); }
    Some(PathBuf::from(std::env::var_os("APPDATA")?).join("xemu").join("xemu").join("xemu.toml"))
}

fn value(document: &DocumentMut, key: &str) -> Option<String> {
    document.get("sys")?.get("files")?.get(key)?.as_str().map(str::trim).filter(|value| !value.is_empty()).map(str::to_owned)
}

/// A file the settings name, when it's there: from xemu's folder, or from the settings' own (older settings).
fn named(program: &Path, settings: &Path, value: &str) -> Option<PathBuf> {
    [program.parent(), settings.parent()].into_iter().flatten().map(|folder| folder.join(value)).find(|path| path.is_file())
}

fn document(settings: &Path) -> Option<DocumentMut> {
    let text = std::fs::metadata(settings).ok().filter(|meta| meta.len() <= 1024 * 1024).and_then(|_| std::fs::read_to_string(settings).ok())?;
    text.parse().ok()
}

/// What xemu can't start without and doesn't have (readiness.rs' gaps: what it is, and "there but not the right one", which
/// is never said here).
pub fn gaps(program: &Path, args: &[String]) -> Vec<(String, bool)> {
    let Some(settings) = settings(program, args) else { return Vec::new() };
    let document = document(&settings);
    NEEDED.iter().filter_map(|(key, label)| {
        let there = document.as_ref().and_then(|document| value(document, key)).is_some_and(|value| named(program, &settings, &value).is_some());
        (!there).then(|| (label.to_string(), false))
    }).collect()
}

/// Whether this xemu's settings name a hard disk, there or not.
pub fn names_a_disk(program: &Path) -> bool {
    settings(program, &[]).and_then(|settings| document(&settings)).is_some_and(|document| value(&document, "hdd_path").is_some())
}

/// Its settings are there but can't be read, so nobody knows where the hard disk is.
pub fn unread(program: &Path) -> bool { settings(program, &[]).is_some_and(|settings| settings.is_file() && document(&settings).is_none()) }

/// The files Core's xemu (in `to`) lacks and the other one has, as (key, the file). The EEPROM goes with the hard disk.
pub fn wanted(from: &Path, to: &Path, mine: &DocumentMut) -> Vec<(&'static str, PathBuf)> {
    let Some(settings) = settings(from, &[]) else { return Vec::new() };
    let Some(theirs) = document(&settings) else { return Vec::new() };
    let has = |key: &str| value(mine, key).is_some_and(|value| to.join(value).is_file());
    let mut list: Vec<(&'static str, PathBuf)> = NEEDED.iter().filter(|(key, _)| !has(key))
        .filter_map(|(key, _)| Some((*key, named(from, &settings, &value(&theirs, key)?)?))).collect();
    if list.iter().any(|(key, _)| *key == "hdd_path") {
        let eeprom = match value(&theirs, EEPROM) { Some(value) => named(from, &settings, &value), None => Some(settings.with_file_name("eeprom.bin")).filter(|path| path.is_file()) };
        list.extend(eeprom.map(|file| (EEPROM, file)));
    }
    list
}

/// Pure: a file name for `name` in a folder where `taken` says which are in use: itself, else "name-2.ext" and on.
pub fn free_name(name: &str, taken: impl Fn(&str) -> bool) -> String {
    if !taken(name) { return name.to_owned(); }
    let (stem, extension) = name.rsplit_once('.').map_or((name, String::new()), |(stem, extension)| (stem, format!(".{extension}")));
    (2..).map(|n| format!("{stem}-{n}{extension}")).find(|name| !taken(name)).unwrap_or_else(|| name.to_owned())
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn xemu_is_ready_only_with_its_three_files_and_the_move_takes_all_four() {
        let root = std::env::temp_dir().join(format!("core-xemu-files-{}", std::process::id()));
        let _ = std::fs::remove_dir_all(&root);
        let (theirs, core) = (root.join("emudeck"), root.join("core"));
        std::fs::create_dir_all(theirs.join("bios")).unwrap();
        std::fs::create_dir_all(&core).unwrap();
        let program = theirs.join("xemu.exe");
        std::fs::write(theirs.join("xemu.toml"), "[sys.files]\nbootrom_path = 'bios/mcpx_1.0.bin'\nflashrom_path = 'bios/Complex_4627.bin'\nhdd_path = 'bios/xbox_hdd.qcow2'\n").unwrap();
        assert_eq!(gaps(&program, &[]).len(), 3);
        assert!(names_a_disk(&program));
        for name in ["mcpx_1.0.bin", "Complex_4627.bin", "xbox_hdd.qcow2"] { std::fs::write(theirs.join("bios").join(name), name).unwrap(); }
        std::fs::write(theirs.join("eeprom.bin"), [7u8; 256]).unwrap();
        assert!(gaps(&program, &[]).is_empty());
        std::fs::write(core.join("xemu.toml"), "[display]\nsetup_nvidia_profile = false\n").unwrap();
        assert_eq!(gaps(&core.join("xemu.exe"), &[]), NEEDED.map(|(_, label)| (label.to_string(), false)));
        assert!(!names_a_disk(&core.join("xemu.exe")));
        let mine = "[display]\nsetup_nvidia_profile = false\n".parse().unwrap();
        assert_eq!(wanted(&program, &core, &mine).iter().map(|(key, _)| *key).collect::<Vec<_>>(), ["bootrom_path", "flashrom_path", "hdd_path", "eeprom_path"]);
        // Core's copy keeps a disk of its own, with its own EEPROM.
        std::fs::write(core.join("mine.qcow2"), "mine").unwrap();
        let mine = "[sys.files]\nhdd_path = 'mine.qcow2'\n".parse().unwrap();
        assert_eq!(wanted(&program, &core, &mine).iter().map(|(key, _)| *key).collect::<Vec<_>>(), ["bootrom_path", "flashrom_path"]);
        let _ = std::fs::remove_dir_all(&root);
    }

    #[test]
    fn a_file_already_there_is_never_written_over() {
        assert_eq!(free_name("eeprom.bin", |_| false), "eeprom.bin");
        assert_eq!(free_name("eeprom.bin", |name| name == "eeprom.bin"), "eeprom-2.bin");
        assert_eq!(free_name("disk", |name| name == "disk"), "disk-2");
    }
}
