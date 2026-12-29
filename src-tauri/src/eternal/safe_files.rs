//! Core 3.4.0 (code check 1, 5, 60): writing a file so a full disk, a locked file or a crash can never leave it empty
//! or cut short. The new bytes go to a temporary file beside the target, are flushed to disk, and only then renamed
//! over it (one step on the same drive). If anything fails, the target is left exactly as it was.

use std::io::Write;
use std::path::{Path, PathBuf};
use std::sync::atomic::{AtomicU64, Ordering};

static NEXT: AtomicU64 = AtomicU64::new(1);

/// A temporary name beside `target`, unique to this process and call.
fn temporary_beside(target: &Path) -> std::io::Result<PathBuf> {
    let parent = target.parent().filter(|parent| !parent.as_os_str().is_empty()).unwrap_or(Path::new("."));
    let name = target.file_name().map(|name| name.to_string_lossy().into_owned()).unwrap_or_else(|| "file".into());
    let id = NEXT.fetch_add(1, Ordering::Relaxed);
    Ok(parent.join(format!(".{name}.core-{}-{id}.tmp", std::process::id())))
}

fn publish(temporary: &Path, target: &Path) -> std::io::Result<()> {
    // std's rename replaces an existing file on Windows (MoveFileEx with REPLACE_EXISTING).
    let result = std::fs::rename(temporary, target);
    if result.is_err() { let _ = std::fs::remove_file(temporary); }
    result
}

/// Writes `bytes` to `target` through a temporary file and a rename. Makes the folder if needed.
pub fn write_replace(target: &Path, bytes: &[u8]) -> std::io::Result<()> {
    if let Some(parent) = target.parent().filter(|parent| !parent.as_os_str().is_empty()) { std::fs::create_dir_all(parent)?; }
    let temporary = temporary_beside(target)?;
    let written = (|| {
        let mut file = std::fs::OpenOptions::new().write(true).create_new(true).open(&temporary)?;
        file.write_all(bytes)?;
        file.sync_all()
    })();
    if let Err(error) = written { let _ = std::fs::remove_file(&temporary); return Err(error); }
    publish(&temporary, target)
}

/// Copies `from` over `to` through a temporary file and a rename, so a copy that fails partway never touches `to`.
/// Returns the bytes copied.
pub fn copy_replace(from: &Path, to: &Path) -> std::io::Result<u64> {
    if let Some(parent) = to.parent().filter(|parent| !parent.as_os_str().is_empty()) { std::fs::create_dir_all(parent)?; }
    let temporary = temporary_beside(to)?;
    let copied = (|| {
        let bytes = std::fs::copy(from, &temporary)?;
        std::fs::OpenOptions::new().write(true).open(&temporary)?.sync_all()?;
        Ok::<u64, std::io::Error>(bytes)
    })();
    match copied {
        Ok(bytes) => publish(&temporary, to).map(|_| bytes),
        Err(error) => { let _ = std::fs::remove_file(&temporary); Err(error) }
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    fn scratch(name: &str) -> PathBuf {
        let dir = std::env::temp_dir().join(format!("core-safe-files-{name}-{}", std::process::id()));
        let _ = std::fs::remove_dir_all(&dir);
        std::fs::create_dir_all(&dir).unwrap();
        dir
    }

    #[test]
    fn a_write_replaces_the_file_and_leaves_nothing_beside_it() {
        let dir = scratch("write");
        let target = dir.join("sub").join("list.json");
        write_replace(&target, b"one").unwrap();
        write_replace(&target, b"two").unwrap();
        assert_eq!(std::fs::read(&target).unwrap(), b"two");
        assert_eq!(std::fs::read_dir(target.parent().unwrap()).unwrap().count(), 1, "no temporary file is left");
        let _ = std::fs::remove_dir_all(&dir);
    }

    #[test]
    fn a_failed_copy_leaves_the_target_as_it_was() {
        let dir = scratch("copy");
        let target = dir.join("save.sav");
        std::fs::write(&target, b"live").unwrap();
        assert!(copy_replace(&dir.join("missing.sav"), &target).is_err());
        assert_eq!(std::fs::read(&target).unwrap(), b"live");
        assert_eq!(std::fs::read_dir(&dir).unwrap().count(), 1);
        std::fs::write(dir.join("kept.sav"), b"kept").unwrap();
        assert_eq!(copy_replace(&dir.join("kept.sav"), &target).unwrap(), 4);
        assert_eq!(std::fs::read(&target).unwrap(), b"kept");
        let _ = std::fs::remove_dir_all(&dir);
    }
}
