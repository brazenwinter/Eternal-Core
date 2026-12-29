//! OptiScaler for a game (Core 1.4.0, OptiMenu / OptiFirstAndBlocked boards). Per game, the switch adds
//! OptiScaler's files to the folder of the game's program and turning it off takes out exactly what Core
//! added, putting back any file of the game's it had to set aside (kept as "<name>.core-backup").
//!
//! - OptiScaler comes from its official GitHub releases (optiscaler/OptiScaler), unpacked once per version
//!   into %LOCALAPPDATA%\Core\Tools\OptiScaler.
//! - Games with anti-cheat (found by its files in the game's folder) can't turn it on: anti-cheat can treat
//!   an injected DLL as cheating and ban the account.
//! - The settings (upscaler, quality, frame generation, sharpness) go into the OptiScaler.ini beside it,
//!   and count from the game's next start. Only the keys Core sets change; the rest stay as OptiScaler has them.
//!   Which keys and names: optiscaler_ini.rs, against the ini that came with the installed release (3.3.0).
//! - What Core added is listed in CoreOptiScaler.json in that folder.

use super::optiscaler_ini as ini;
use serde::{Deserialize, Serialize};
use std::fs;
use std::io;
use std::path::{Component, Path, PathBuf};
use std::sync::{LazyLock, Mutex};
use std::time::Duration;

const RELEASES: &str = "https://api.github.com/repos/optiscaler/OptiScaler/releases/latest";
const DOWNLOADS: &str = "https://github.com/optiscaler/OptiScaler/releases/download/";
const MANIFEST: &str = "CoreOptiScaler.json";
/// The name OptiScaler's DLL takes in the game's folder (its own default).
const PROXY: &str = "dxgi.dll";
const BACKUP: &str = ".core-backup";
const INI: &str = "OptiScaler.ini";
/// Core 3.5.0 (Aster 1.3's layout, gate file category 2): OptiScaler's own folder beside the game's program. Only the DLL the
/// game loads and the settings files stay beside the program; the rest goes in here, found through `[Libraries]
/// OptiDllPath`, and only with a release whose own ini has that key (older ones keep the flat layout).
const OWN: &str = "core-optiscaler";
const BESIDE: [&str; 2] = ["optiscaler.ini", "fakenvapi.ini"];
/// One change to a game's ini at a time (the settings page and the one-time correction).
static WRITING: Mutex<()> = Mutex::new(());

static CLIENT: LazyLock<reqwest::Client> = LazyLock::new(|| reqwest::Client::builder()
    .user_agent("Core (Eternal) OptiScaler setup")
    .timeout(Duration::from_secs(300))
    .build()
    .unwrap_or_default());

#[derive(Serialize, Clone, Default)]
#[serde(rename_all = "camelCase")]
pub struct Gpu { pub vendor: String, pub name: String, pub fsr4: bool }

#[derive(Serialize, Clone, Default)]
#[serde(rename_all = "camelCase")]
pub struct State {
    /// Core found the game's program, so OptiScaler can go beside it.
    pub supported: bool,
    pub installed: bool,
    pub version: Option<String>,
    /// The anti-cheat found in the game's folder, which keeps OptiScaler off.
    pub anti_cheat: Option<String>,
    pub gpu: Gpu,
    /// Core 3.4.0 (tour 13, board M34FrameGen): the game's program loads DirectX 12 (its import or delay-load table names
    /// d3d12.dll). OptiScaler's frame generation is offered only then. None: the program couldn't be read.
    pub dx12: Option<bool>,
    /// Core 3.4.0 (4K 120): the upscalers the game ships beside its program ("dlss", "fsr", "xess"), not OptiScaler's own files.
    /// OptiScaler's FSR 4 and its frame generation need one of them.
    pub upscalers: Vec<String>,
}

#[derive(Deserialize, Serialize, Clone, Default)]
#[serde(rename_all = "camelCase")]
pub struct Choice {
    /// "fsr4" | "fsr31" | "xess" | "dlss"
    pub upscaler: String,
    /// "native" | "quality" | "balanced" | "performance" | "ultra"
    pub quality: String,
    /// "off" | "fsr" | "xess"
    pub framegen: String,
    /// 0–100
    pub sharpness: u8,
}

#[derive(Deserialize, Serialize, Default)]
struct Manifest {
    version: String,
    files: Vec<String>,
    backups: Vec<String>,
    /// Core 3.5.0 (from Aster 1.3): the game has had a good session with it, so one crash alone doesn't take it out.
    #[serde(default)]
    proven: bool,
}

fn tools() -> Option<PathBuf> {
    std::env::var_os("LOCALAPPDATA").map(|root| PathBuf::from(root).join("Core").join("Tools").join("OptiScaler"))
}

fn lower_name(path: &Path) -> String { path.file_name().map(|name| name.to_string_lossy().to_lowercase()).unwrap_or_default() }

/// Walks a folder breadth-first, at most `depth` levels and `limit` entries.
fn walk(root: &Path, depth: usize, limit: usize, mut visit: impl FnMut(&Path, bool) -> bool) {
    let mut queue = vec![(root.to_path_buf(), 0usize)];
    let mut seen = 0usize;
    while let Some((dir, level)) = queue.pop() {
        let Ok(entries) = fs::read_dir(&dir) else { continue };
        for entry in entries.flatten() {
            seen += 1;
            if seen > limit { return; }
            let path = entry.path();
            let is_dir = entry.file_type().map(|kind| kind.is_dir()).unwrap_or(false);
            if !visit(&path, is_dir) { return; }
            if is_dir && level + 1 < depth { queue.insert(0, (path, level + 1)); }
        }
    }
}

const ANTI_CHEATS: &[(&str, &str)] = &[
    ("easyanticheat", "Easy Anti-Cheat"), ("battleye", "BattlEye"), ("beservice", "BattlEye"), ("vgk.sys", "Vanguard"),
    ("vanguard", "Vanguard"), ("eaanticheat", "EA Anti-Cheat"), ("xigncode", "XIGNCODE3"), ("gameguard", "nProtect GameGuard"),
    ("nprotect", "nProtect GameGuard"), ("mhyprot", "miHoYo anti-cheat"), ("pnkbstr", "PunkBuster"), ("punkbuster", "PunkBuster"),
    ("faceit", "FACEIT"), ("anticheatexpert", "Anti-Cheat Expert"), ("denuvo-anticheat", "Denuvo Anti-Cheat"), ("equ8", "EQU8"),
];

/// Core 3.5.0: OptiScaler's words for anti-cheat files, which match anywhere in a name, are part of the shared anti-cheat
/// check's folder scan (eternal/anticheat.rs).
pub(crate) fn anti_cheat_word(name: &str) -> Option<&'static str> {
    let name = name.to_lowercase();
    ANTI_CHEATS.iter().find(|(needle, _)| name.contains(needle)).map(|(_, label)| *label)
}

/// Core 3.5.0: the anti-cheat that keeps OptiScaler off, from the shared check. OptiScaler stays off where the check says
/// no (as before, on any anti-cheat Core finds; now also on Quick Resume's online list and Steam's VAC mark). A game the
/// check is unsure about is treated as before.
fn anti_cheat(app: &tauri::AppHandle, game: &str) -> Option<String> {
    let answer = crate::eternal::anticheat::check_id(app, game);
    answer.no().then(|| answer.product.unwrap_or_else(|| "anti-cheat".into()))
}

/// Core 3.4.0: the same program for 4K 120 (four_k.rs).
pub(crate) fn game_exe_in(folder: &Path) -> Option<PathBuf> { game_exe(folder) }

/// The game's own program: Unreal's "-Win64-Shipping.exe" first, otherwise the largest program that isn't
/// a launcher, installer or crash reporter.
fn game_exe(folder: &Path) -> Option<PathBuf> {
    const SKIP: &[&str] = &["unins", "crash", "launcher", "setup", "redist", "vc_", "dxsetup", "prereq", "cefprocess", "helper", "report", "easyanticheat", "battleye", "updater"];
    let mut best: Option<(u8, u64, PathBuf)> = None;
    walk(folder, 5, 30_000, |path, is_dir| {
        if is_dir { return true; }
        let name = lower_name(path);
        if !name.ends_with(".exe") || SKIP.iter().any(|skip| name.contains(skip)) { return true; }
        let size = fs::metadata(path).map(|meta| meta.len()).unwrap_or(0);
        let rank = if name.ends_with("-win64-shipping.exe") { 2 } else { 1 };
        if best.as_ref().is_none_or(|(r, s, _)| (rank, size) > (*r, *s)) { best = Some((rank, size, path.to_path_buf())); }
        true
    });
    best.map(|(_, _, path)| path)
}

fn game_folder(app: &tauri::AppHandle, game: &str) -> Option<PathBuf> {
    use tauri::Manager;
    let found = crate::find_game(&app.state::<crate::store::AppState>(), game)?;
    let dir = PathBuf::from(found.install_dir?);
    dir.is_dir().then_some(dir)
}

#[cfg(windows)]
fn gpu() -> Gpu {
    use windows_sys::Win32::System::Registry::{RegGetValueW, HKEY_LOCAL_MACHINE, RRF_RT_REG_SZ};
    const CLASS: &str = r"SYSTEM\CurrentControlSet\Control\Class\{4d36e968-e325-11ce-bfc1-08002be10318}";
    let value: Vec<u16> = "DriverDesc".encode_utf16().chain(Some(0)).collect();
    let names: Vec<String> = (0..16).filter_map(|index| {
        let key: Vec<u16> = format!(r"{CLASS}\{index:04}").encode_utf16().chain(Some(0)).collect();
        let mut buffer = [0u16; 256];
        let mut size = (buffer.len() * 2) as u32;
        let status = unsafe { RegGetValueW(HKEY_LOCAL_MACHINE, key.as_ptr(), value.as_ptr(), RRF_RT_REG_SZ,
            std::ptr::null_mut(), buffer.as_mut_ptr().cast(), &mut size) };
        if status != 0 { return None; }
        let end = buffer.iter().position(|unit| *unit == 0).unwrap_or(buffer.len());
        Some(String::from_utf16_lossy(&buffer[..end]))
    }).collect();
    let pick = names.iter().find(|name| { let l = name.to_lowercase(); l.contains("radeon") || l.contains("geforce") || l.contains("nvidia") || l.contains("arc") })
        .or(names.first()).cloned().unwrap_or_default();
    let lower = pick.to_lowercase();
    let vendor = if lower.contains("nvidia") || lower.contains("geforce") { "nvidia" } else if lower.contains("radeon") || lower.contains("amd") { "amd" }
        else if lower.contains("intel") || lower.contains("arc") { "intel" } else { "other" };
    // FSR 4 runs on Radeon RX 9000 cards (RDNA 4).
    let fsr4 = vendor == "amd" && lower.split_whitespace().any(|word| word.len() == 4 && word.starts_with('9') && word.chars().all(|ch| ch.is_ascii_digit()));
    Gpu { vendor: vendor.into(), name: pick, fsr4 }
}
#[cfg(not(windows))]
fn gpu() -> Gpu { Gpu::default() }

fn read_manifest(folder: &Path) -> Option<Manifest> {
    serde_json::from_str(&fs::read_to_string(folder.join(MANIFEST)).ok()?).ok()
}

/// The game's own program, as Core finds it in the game's folder.
pub(crate) fn program_of(app: &tauri::AppHandle, game: &str) -> Option<PathBuf> {
    game_exe(&game_folder(app, game)?)
}

pub fn state(app: &tauri::AppHandle, game: &str) -> State {
    let gpu = gpu();
    let Some(root) = game_folder(app, game) else { return State { gpu, ..State::default() } };
    let exe = game_exe(&root);
    let target = exe.as_ref().and_then(|exe| exe.parent().map(Path::to_path_buf));
    let manifest = target.as_deref().and_then(read_manifest);
    State {
        supported: target.is_some(),
        installed: manifest.is_some(),
        version: manifest.map(|m| m.version),
        anti_cheat: anti_cheat(app, game),
        gpu,
        dx12: exe.as_deref().and_then(exe_imports_d3d12),
        upscalers: target.as_deref().map(|folder| {
            let ours: Vec<String> = read_manifest(folder).map(|manifest| manifest.files.iter().map(|file| file.to_lowercase()).collect()).unwrap_or_default();
            let names: Vec<String> = fs::read_dir(folder).map(|entries| entries.flatten().map(|entry| entry.file_name().to_string_lossy().to_lowercase())
                .filter(|name| !ours.contains(name)).collect()).unwrap_or_default();
            game_upscalers(&names)
        }).unwrap_or_default(),
    }
}

/// Pure: the upscalers a game's own files name (lower-case file names beside its program).
pub fn game_upscalers(names: &[String]) -> Vec<String> {
    let mut found = Vec::new();
    if names.iter().any(|name| name.starts_with("nvngx_dlss")) { found.push("dlss".to_string()); }
    if names.iter().any(|name| name.starts_with("ffx_fsr2") || name.starts_with("ffx_fsr3") || name.starts_with("amd_fidelityfx")) { found.push("fsr".to_string()); }
    if names.iter().any(|name| name.starts_with("libxess")) { found.push("xess".to_string()); }
    found
}

/// Core 3.4.0: whether a Windows program names d3d12.dll in its import or delay-load table. Only the PE headers and the two
/// tables are read (never the whole program, which can be hundreds of MB); None when it isn't a program Core can read.
pub fn exe_imports_d3d12(exe: &Path) -> Option<bool> {
    use std::io::{Read, Seek, SeekFrom};
    let file = std::cell::RefCell::new(fs::File::open(exe).ok()?);
    imports_d3d12_with(|at, len| {
        let mut file = file.borrow_mut();
        file.seek(SeekFrom::Start(at as u64)).ok()?;
        let mut buffer = vec![0u8; len];
        file.read_exact(&mut buffer).ok()?;
        Some(buffer)
    })
}

/// The same for a program already in memory (tests; join of 3.4.0: test-only, so no unused-function warning).
#[cfg(test)]
pub fn imports_d3d12(bytes: &[u8]) -> Option<bool> {
    imports_d3d12_with(|at, len| bytes.get(at..at.checked_add(len)?).map(<[u8]>::to_vec))
}

fn imports_d3d12_with(read: impl Fn(usize, usize) -> Option<Vec<u8>>) -> Option<bool> {
    let u16_at = |at: usize| read(at, 2).map(|b| u16::from_le_bytes([b[0], b[1]]));
    let u32_at = |at: usize| read(at, 4).map(|b| u32::from_le_bytes([b[0], b[1], b[2], b[3]]));
    if read(0, 2)? != b"MZ" { return None; }
    let pe = u32_at(0x3c)? as usize;
    if read(pe, 4)? != b"PE\0\0" { return None; }
    let sections = u16_at(pe + 6)? as usize;
    let optional_size = u16_at(pe + 20)? as usize;
    let optional = pe + 24;
    let directories = match u16_at(optional)? { 0x10b => optional + 96, 0x20b => optional + 112, _ => return None };
    let table = optional + optional_size;
    let to_offset = |rva: u32| -> Option<usize> {
        (0..sections.min(96)).find_map(|index| {
            let at = table + index * 40;
            let size = u32_at(at + 8)?.max(u32_at(at + 16)?);
            let start = u32_at(at + 12)?;
            let raw = u32_at(at + 20)?;
            (rva >= start && rva < start.saturating_add(size)).then(|| (rva - start + raw) as usize)
        })
    };
    let is_d3d12 = |rva: u32| -> bool {
        let Some(at) = to_offset(rva) else { return false };
        read(at, 10).is_some_and(|name| name.eq_ignore_ascii_case(b"d3d12.dll\0"))
    };
    let mut read_any = false;
    // Directory 1: imports (20-byte entries, name at +12). Directory 13: delay-loaded imports (32-byte entries, name at +4).
    for (directory, entry, name_field) in [(1usize, 20usize, 12usize), (13, 32, 4)] {
        let rva = u32_at(directories + directory * 8)?;
        if rva == 0 { continue; }
        let Some(mut at) = to_offset(rva) else { continue };
        read_any = true;
        for _ in 0..512 {
            let Some(name) = u32_at(at + name_field) else { break };
            if name == 0 { break; }
            if is_d3d12(name) { return Some(true); }
            at += entry;
        }
    }
    read_any.then_some(false)
}

fn safe(path: &Path) -> bool {
    !path.as_os_str().is_empty() && path.components().all(|part| matches!(part, Component::Normal(_)))
}

/// Downloads and unpacks the latest release once; returns its folder and version.
async fn release() -> Result<(PathBuf, String), String> {
    let root = tools().ok_or("No place for Core's tools")?;
    let latest: serde_json::Value = CLIENT.get(RELEASES).header("Accept", "application/vnd.github+json").send().await
        .map_err(|_| "GitHub didn't answer".to_string())?
        .json().await.map_err(|_| "GitHub's answer was unreadable".to_string())?;
    let version: String = latest.get("tag_name").and_then(|tag| tag.as_str()).unwrap_or("latest")
        .chars().filter(|ch| ch.is_ascii_alphanumeric() || matches!(ch, '.' | '-' | '_')).take(40).collect();
    let unpacked = root.join(&version);
    if unpacked.join("OptiScaler.dll").is_file() { return Ok((unpacked, version)); }
    let asset = latest.get("assets").and_then(|assets| assets.as_array()).and_then(|assets| assets.iter().find(|asset| {
        let name = asset.get("name").and_then(|name| name.as_str()).unwrap_or("").to_ascii_lowercase();
        name.contains("optiscaler") && name.ends_with(".7z")
    })).ok_or("No OptiScaler download in its release")?;
    let url = asset.get("browser_download_url").and_then(|url| url.as_str()).ok_or("No OptiScaler download")?;
    if !url.starts_with(DOWNLOADS) { return Err("Unexpected download address".into()); }
    let bytes = CLIENT.get(url).send().await.map_err(|_| "The download didn't start".to_string())?
        .bytes().await.map_err(|_| "The download didn't finish".to_string())?;
    if bytes.len() > 512 * 1024 * 1024 { return Err("The download is too large".into()); }
    let staging = root.join(format!("{version}.partial"));
    let _ = fs::remove_dir_all(&staging);
    fs::create_dir_all(&staging).map_err(|error| error.to_string())?;
    let archive = staging.join("release.7z");
    fs::write(&archive, &bytes).map_err(|error| error.to_string())?;
    let out = staging.join("files");
    let target = out.clone();
    tauri::async_runtime::spawn_blocking(move || unpack(&archive, &target)).await.map_err(|_| "Unpacking stopped".to_string())??;
    // An archive that wraps everything in one folder: use that folder.
    let mut top = out.clone();
    if !top.join("OptiScaler.dll").is_file() {
        let only: Vec<PathBuf> = fs::read_dir(&out).map_err(|error| error.to_string())?.flatten().map(|entry| entry.path()).collect();
        if only.len() == 1 && only[0].join("OptiScaler.dll").is_file() { top = only[0].clone(); }
    }
    if !top.join("OptiScaler.dll").is_file() { return Err("The release has no OptiScaler.dll".into()); }
    let _ = fs::remove_dir_all(&unpacked);
    fs::rename(&top, &unpacked).map_err(|error| error.to_string())?;
    let _ = fs::remove_dir_all(&staging);
    crate::log::info(&format!("[core] optiscaler: release {version} unpacked"));
    Ok((unpacked, version))
}

fn unpack(archive: &Path, out: &Path) -> Result<(), String> {
    let file = fs::File::open(archive).map_err(|error| error.to_string())?;
    let mut reader = sevenz_rust2::ArchiveReader::new_with_memory_limit(file, sevenz_rust2::Password::empty(), 512 * 1024)
        .map_err(|_| "The download isn't a 7-Zip archive".to_string())?;
    reader.set_thread_count(1);
    if reader.archive().files.len() > 2000 { return Err("The archive is too large".into()); }
    let mut written: u64 = 0;
    reader.for_each_entries(|entry, input| {
        let relative = PathBuf::from(entry.name().replace('\\', "/"));
        if !safe(&relative) || entry.is_anti_item() { return Err(io::Error::other("unsafe path").into()); }
        let path = out.join(&relative);
        if entry.is_directory() {
            fs::create_dir_all(&path)?;
            return Ok(true);
        }
        if let Some(parent) = path.parent() { fs::create_dir_all(parent)?; }
        let mut file = fs::File::create(&path)?;
        written += io::copy(input, &mut file)?;
        if written > 1024 * 1024 * 1024 { return Err(io::Error::other("too large").into()); }
        Ok(true)
    }).map_err(|error| format!("Unpacking failed ({error})"))
}

/// The release's files that go beside the game: its DLLs (OptiScaler.dll as dxgi.dll), its ini, and the
/// folders of runtimes it ships; never its scripts, readmes or licences. Core 3.5.0: with `own`, all but the DLL the game
/// loads and the settings files go in OptiScaler's own folder (`target`).
fn release_files(release: &Path, own: bool) -> Vec<(PathBuf, PathBuf)> {
    let mut files = Vec::new();
    walk(release, 4, 5000, |path, is_dir| {
        if is_dir { return true; }
        let Ok(relative) = path.strip_prefix(release) else { return true };
        let lower = relative.to_string_lossy().to_lowercase().replace('\\', "/");
        if lower.starts_with("licenses/") || lower.starts_with("licences/") { return true; }
        let keep = [".dll", ".ini", ".json", ".dat", ".bin"].iter().any(|ext| lower.ends_with(ext));
        if !keep || lower == MANIFEST.to_lowercase() { return true; }
        files.push((path.to_path_buf(), target(relative, &lower, own)));
        true
    });
    files
}

/// Pure: where one of the release's files goes, relative to the game's program.
fn target(relative: &Path, lower: &str, own: bool) -> PathBuf {
    if lower == "optiscaler.dll" { return PathBuf::from(PROXY); }
    if !own || BESIDE.contains(&lower) { return relative.to_path_buf(); }
    Path::new(OWN).join(relative)
}

/// Core 3.5.0: the release's ini knows where to find its libraries, so its own folder can be used.
fn knows_own_folder(release: &Path) -> bool {
    fs::read_to_string(release.join(INI)).is_ok_and(|text| ini::Reference::read(&text).has("Libraries", "OptiDllPath"))
}

/// Folders OptiScaler's own folder left empty, deepest first; one with anything else in it stays.
fn remove_empty_own(folder: &Path) {
    let own = folder.join(OWN);
    let mut dirs = Vec::new();
    walk(&own, 6, 5000, |path, is_dir| { if is_dir { dirs.push(path.to_path_buf()); } true });
    dirs.sort_by_key(|dir| std::cmp::Reverse(dir.components().count()));
    for dir in dirs { let _ = fs::remove_dir(dir); }
    let _ = fs::remove_dir(&own);
}

pub async fn install(app: &tauri::AppHandle, game: &str) -> Result<State, String> {
    let root = game_folder(app, game).ok_or("Core can't find this game's folder")?;
    if let Some(found) = anti_cheat(app, game) { return Err(format!("This game uses {found}, so OptiScaler stays off")); }
    let folder = game_exe(&root).and_then(|exe| exe.parent().map(Path::to_path_buf)).ok_or("Core can't find this game's program")?;
    if read_manifest(&folder).is_some() { return Ok(state(app, game)); }
    let (release, version) = release().await?;
    let own = knows_own_folder(&release);
    let mut manifest = Manifest { version, files: Vec::new(), backups: Vec::new(), proven: false };
    // Core 3.4.0 (code check note N0153): the record is written before each step, with the step's file already listed,
    // so an install cut off half way (Core closed, the power went) can still be undone from it.
    let save = |manifest: &Manifest| -> Result<(), String> {
        let text = serde_json::to_string_pretty(manifest).map_err(|error| error.to_string())?;
        super::safe_files::write_replace(&folder.join(MANIFEST), text.as_bytes()).map_err(|error| error.to_string())
    };
    let result = (|| -> Result<(), String> {
        for (source, relative) in release_files(&release, own) {
            let target = folder.join(&relative);
            let name = relative.to_string_lossy().replace('\\', "/");
            if target.exists() {
                // The ini a player already tuned stays; a game's own file is set aside, never overwritten.
                if name.eq_ignore_ascii_case(INI) { continue; }
                let backup = PathBuf::from(format!("{}{BACKUP}", target.display()));
                if backup.exists() { return Err(format!("{name} already has a backup beside it; Core leaves this game alone")); }
                manifest.backups.push(name.clone());
                manifest.files.push(name.clone());
                save(&manifest)?;
                fs::rename(&target, &backup).map_err(|_| format!("{name} is in use; close the game and try again"))?;
            } else {
                manifest.files.push(name.clone());
                save(&manifest)?;
            }
            if let Some(parent) = target.parent() { fs::create_dir_all(parent).map_err(|error| error.to_string())?; }
            fs::copy(&source, &target).map_err(|error| { let _ = fs::remove_file(&target); format!("Couldn't copy {name} ({error})") })?;
        }
        // Core 3.5.0: OptiScaler finds the rest of itself in its own folder (the player's own ini gets only this key).
        if own { write_ini(&folder, &ini::set(&read_ini(&folder)?, "Libraries", "OptiDllPath", OWN))?; }
        save(&manifest)
    })();
    if let Err(error) = result {
        // The record goes only once everything is back as it was; otherwise it stays, so turning it off can finish.
        if undo(&folder, &manifest).is_ok() { let _ = fs::remove_file(folder.join(MANIFEST)); remove_empty_own(&folder); }
        return Err(error);
    }
    crate::log::info(&format!("[core] optiscaler: added to {} ({} files{})", folder.display(), manifest.files.len(), if own { ", its own folder" } else { "" }));
    Ok(state(app, game))
}

/// Takes out what Core added and puts back what it set aside.
fn undo(folder: &Path, manifest: &Manifest) -> Result<(), String> {
    let mut failed = None;
    for name in &manifest.files {
        let relative = PathBuf::from(name);
        if !safe(&relative) { continue; }
        // Core 3.4.0 (code check 3): a file Core set aside whose backup is gone is already the game's own file again
        // (an earlier try put it back): it stays. Without this, a second try deleted the game's restored DLLs.
        let target = folder.join(&relative);
        if manifest.backups.iter().any(|backed| backed.eq_ignore_ascii_case(name)) && !PathBuf::from(format!("{}{BACKUP}", target.display())).exists() { continue; }
        if let Err(error) = fs::remove_file(&target) {
            if error.kind() != io::ErrorKind::NotFound { failed = Some(format!("{name} is in use; close the game and try again")); }
        }
    }
    for name in &manifest.backups {
        let relative = PathBuf::from(name);
        if !safe(&relative) { continue; }
        let target = folder.join(&relative);
        let backup = PathBuf::from(format!("{}{BACKUP}", target.display()));
        if backup.exists() && !target.exists() && fs::rename(&backup, &target).is_err() {
            failed = Some(format!("{name} couldn't be put back; close the game and try again"));
        }
    }
    failed.map_or(Ok(()), Err)
}

pub fn remove(app: &tauri::AppHandle, game: &str) -> Result<State, String> {
    let root = game_folder(app, game).ok_or("Core can't find this game's folder")?;
    // Core 3.4.0 (code check 3): never while the game runs or waits suspended; its DLLs are loaded.
    if super::resume::in_use(app, game) || super::forge::running::running_in(&root) {
        return Err("Close the game first; OptiScaler comes out once it's closed.".into());
    }
    let folder = game_exe(&root).and_then(|exe| exe.parent().map(Path::to_path_buf)).ok_or("Core can't find this game's program")?;
    let Some(manifest) = read_manifest(&folder) else { return Ok(state(app, game)) };
    undo(&folder, &manifest)?;
    // The ini Core added goes with it; one the player had before stays (it isn't in the list).
    fs::remove_file(folder.join(MANIFEST)).map_err(|error| error.to_string())?;
    remove_empty_own(&folder); // Core 3.5.0: its own folder goes once it's empty
    crate::log::info(&format!("[core] optiscaler: taken out of {}", folder.display()));
    Ok(state(app, game))
}

/// The ini that came with the installed release, kept where it was unpacked; without it, the game's own.
fn reference(version: &str, own: &str) -> ini::Reference {
    let shipped = safe(Path::new(version)).then(tools).flatten().and_then(|root| fs::read_to_string(root.join(version).join(INI)).ok());
    ini::Reference::read(shipped.as_deref().unwrap_or(own))
}

/// The game's ini; empty when there is none. One that can't be read is an error: writing over it would lose the rest of it.
fn read_ini(folder: &Path) -> Result<String, String> {
    match fs::read_to_string(folder.join(INI)) {
        Err(error) if error.kind() == io::ErrorKind::NotFound => Ok(String::new()),
        read => read.map_err(|error| format!("OptiScaler's settings can't be read ({error})")),
    }
}

/// Written beside the ini, then put in its place, so it is never half there.
fn write_ini(folder: &Path, text: &str) -> Result<(), String> {
    let part = folder.join(format!("{INI}.core-new"));
    fs::write(&part, text).and_then(|_| fs::rename(&part, folder.join(INI))).map_err(|error| {
        let _ = fs::remove_file(&part);
        format!("OptiScaler's settings can't be written ({error})")
    })
}

/// One line for the log with every key the installed release doesn't take.
fn log_missing(version: &str, game: &str, missing: &[ini::Missing]) {
    if missing.is_empty() { return; }
    let keys: Vec<&str> = missing.iter().map(|entry| entry.key.as_str()).collect();
    crate::log::info(&format!("[core:optiscaler] {version} doesn't take {} ({game}): not written", keys.join(", ")));
}

/// Writes the choice. An error also when the installed release doesn't take a part of it: the rest is written.
pub fn configure(app: &tauri::AppHandle, game: &str, choice: &Choice) -> Result<(), String> {
    let root = game_folder(app, game).ok_or("Core can't find this game's folder")?;
    let folder = game_exe(&root).and_then(|exe| exe.parent().map(Path::to_path_buf)).ok_or("Core can't find this game's program")?;
    let manifest = read_manifest(&folder).ok_or("OptiScaler isn't on for this game")?;
    let mut missing = {
        let _writing = WRITING.lock().unwrap_or_else(|error| error.into_inner());
        let text = read_ini(&folder)?;
        let out = ini::apply(&text, &reference(&manifest.version, &text), choice);
        write_ini(&folder, &out.text)?;
        out.missing
    };
    log_missing(&manifest.version, game, &missing);
    let present: Vec<String> = manifest.files.iter().filter(|name| folder.join(name).is_file()).map(|name| lower_name(Path::new(name))).collect();
    let files = ini::missing_files(&choice.framegen, &present);
    if !files.is_empty() {
        crate::log::info(&format!("[core:optiscaler] {} frame generation {} needs {}, not among the files Core added ({game})", manifest.version, choice.framegen, files.join(", ")));
        missing.push(ini::Missing::frame_gen_file(files[0]));
    }
    crate::log::info(&format!("[core] optiscaler: settings saved for {game} ({}, {}, frame gen {})", choice.upscaler, choice.quality, choice.framegen));
    ini::told(&manifest.version, &missing).map_or(Ok(()), Err)
}

/// Whether the game's ini was looked at: false while it runs or waits in Quick Resume, or isn't in the library yet.
fn correct(app: &tauri::AppHandle, game: &str) -> bool {
    if super::resume::in_use(app, game) { return false; }
    let Some(root) = game_folder(app, game) else { return false };
    let Some(exe) = game_exe(&root) else { return true };
    let (Some(folder), Some(program)) = (exe.parent(), exe.file_name()) else { return true };
    let Some(manifest) = read_manifest(folder) else { return true };
    let _writing = WRITING.lock().unwrap_or_else(|error| error.into_inner());
    let Ok(text) = read_ini(folder) else { return true };
    let lossless = {
        use tauri::Manager;
        let state = app.state::<crate::store::AppState>();
        let user = state.user.lock().unwrap_or_else(|error| error.into_inner());
        super::picture::frame_generation(&user.settings, game)
    };
    let Some(out) = ini::correct(&text, &reference(&manifest.version, &text), lossless) else { return true };
    if super::procs::running(&program.to_string_lossy()) || super::resume::in_use(app, game) { return false; }
    match write_ini(folder, &out.text) {
        Ok(()) => crate::log::info(&format!("[core:optiscaler] {} old frame generation keys corrected, once ({game}{})", manifest.version, if lossless { "; off, Lossless Scaling makes the frames" } else { "" })),
        Err(error) => crate::log::info(&format!("[core:optiscaler] {} not corrected ({game}): {error}", manifest.version)),
    }
    log_missing(&manifest.version, game, &out.missing);
    true
}

/// Core 3.3.0: the games set up before it get their frame generation keys corrected once (`ini::correct`), a minute and a
/// half after Core starts. One that is running is tried again every five minutes for an hour, then at Core's next start.
pub fn start(app: &tauri::AppHandle) {
    use tauri::Manager;
    let app = app.clone();
    tauri::async_runtime::spawn(async move {
        tokio::time::sleep(Duration::from_secs(90)).await;
        let mut games: Vec<String> = {
            // A very slow start: at Core's next one.
            let Some(state) = app.try_state::<crate::store::AppState>() else { return };
            let user = state.user.lock().unwrap_or_else(|error| error.into_inner());
            user.settings.aster.as_ref().and_then(|aster| aster.get("coreOptiGames")).and_then(serde_json::Value::as_object)
                .map(|games| games.keys().cloned().collect()).unwrap_or_default()
        };
        for _ in 0..12 {
            let (at, list) = (app.clone(), games);
            games = tauri::async_runtime::spawn_blocking(move || list.into_iter().filter(|game| !correct(&at, game)).collect()).await.unwrap_or_default();
            if games.is_empty() { return; }
            tokio::time::sleep(Duration::from_secs(300)).await;
        }
    });
}

// ---- Core 3.5.0, from Aster 1.3 (src-tauri/src/optiscaler.rs `after_session`, `not_started`): taken out after a crash.

/// A session shorter than this that failed is laid at OptiScaler's door.
const TOO_SOON: u64 = 60;
/// A session this long proves the game gets along with it.
const LONG_ENOUGH: u64 = 300;

/// Pure: whether a session ended as a failed start. Only a crash status of Windows counts for certain (many games answer 1
/// to a normal close), or a launch from Core that ended before any window of the game was seen.
pub(crate) fn failed(from_core: bool, seen: bool, code: Option<u32>) -> bool {
    let crash = code.is_some_and(|code| code == 0x8000_0003 || (0xC000_0000..0xF000_0000).contains(&code) && code != 0xC000_013A);
    crash || from_core && !seen && code != Some(0)
}

/// Pure: what a session's end does to OptiScaler in a game: None, it stays; Some(true), out; Some(false), on trial again.
pub(crate) fn after_crash(proven: bool, seconds: u64, closed_by_core: bool, from_core: bool, seen: bool, code: Option<u32>) -> Option<bool> {
    (!closed_by_core && seconds < TOO_SOON && failed(from_core, seen, code)).then_some(!proven)
}

fn save_manifest(folder: &Path, manifest: &Manifest) {
    if let Ok(text) = serde_json::to_string_pretty(manifest) { let _ = super::safe_files::write_replace(&folder.join(MANIFEST), text.as_bytes()); }
}

/// After every session of a game (launcher.rs). A game that crashed, or never showed its window, in its first minute with
/// OptiScaler, before any good session with it, has it taken out, so the next start is a clean one; a game that had good
/// sessions is put back on trial instead, and the next such crash takes it out. A long session proves it.
pub fn after_session(app: &tauri::AppHandle, game: &str, seconds: u64, closed_by_core: bool, from_core: bool, seen: bool, code: Option<u32>) {
    if seconds >= TOO_SOON && seconds < LONG_ENOUGH { return; }
    // A launch cut by the PC's sleep says nothing about it.
    if crate::system::woke_lately() { return; }
    let (app, game) = (app.clone(), game.to_owned());
    // Off the launcher's thread: it reads the game's folder.
    std::thread::spawn(move || {
        let Some(folder) = game_folder(&app, &game).and_then(|root| game_exe(&root)).and_then(|exe| exe.parent().map(Path::to_path_buf)) else { return };
        let Some(mut manifest) = read_manifest(&folder) else { return };
        if seconds >= LONG_ENOUGH {
            if !manifest.proven { manifest.proven = true; save_manifest(&folder, &manifest); }
            return;
        }
        match after_crash(manifest.proven, seconds, closed_by_core, from_core, seen, code) {
            None => {}
            Some(false) => {
                manifest.proven = false;
                save_manifest(&folder, &manifest);
                crate::log::info(&format!("[core] optiscaler: {game} crashed with it, on trial again"));
            }
            Some(true) => {
                // The program may need a moment to be gone.
                for _ in 0..5 {
                    std::thread::sleep(Duration::from_secs(2));
                    match remove(&app, &game) {
                        Ok(_) => {
                            crate::log::warn(&format!("[core] optiscaler: {game} ended at once with it (code={code:?}), taken out"));
                            return;
                        }
                        Err(_) => continue,
                    }
                }
                crate::log::warn(&format!("[core] optiscaler: {game} ended at once with it, could not take it out yet"));
            }
        }
    });
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn a_crash_in_the_first_minute_takes_it_out_unless_the_game_did_well_with_it() {
        let crash = Some(0xC000_0005);
        assert_eq!(after_crash(false, 20, false, true, true, crash), Some(true));
        assert_eq!(after_crash(true, 20, false, true, true, crash), Some(false));
        // A normal close, a close by Core, or a later crash never counts.
        assert_eq!(after_crash(false, 20, false, true, true, Some(1)), None);
        assert_eq!(after_crash(false, 20, true, true, true, crash), None);
        assert_eq!(after_crash(false, 90, false, true, true, crash), None);
        // Ctrl+C is no crash; a launch from Core that never showed a window is a failed start.
        assert!(!failed(false, true, Some(0xC000_013A)));
        assert!(failed(true, false, Some(1)));
        assert!(!failed(true, false, Some(0)));
        assert!(!failed(false, false, None));
    }

    /// A smallest PE32+ with one section and an import table naming `dll`.
    fn program(dll: &str, delay: bool) -> Vec<u8> {
        let mut bytes = vec![0u8; 0x400];
        bytes[0..2].copy_from_slice(b"MZ");
        bytes[0x3c..0x40].copy_from_slice(&0x80u32.to_le_bytes());
        bytes[0x80..0x84].copy_from_slice(b"PE\0\0");
        bytes[0x86..0x88].copy_from_slice(&1u16.to_le_bytes()); // one section
        bytes[0x94..0x96].copy_from_slice(&240u16.to_le_bytes()); // optional header size
        let optional = 0x98;
        bytes[optional..optional + 2].copy_from_slice(&0x20bu16.to_le_bytes());
        let directories = optional + 112;
        let (slot, name_field) = if delay { (13, 4) } else { (1, 12) };
        bytes[directories + slot * 8..directories + slot * 8 + 4].copy_from_slice(&0x1000u32.to_le_bytes());
        let section = optional + 240;
        bytes[section + 8..section + 12].copy_from_slice(&0x200u32.to_le_bytes()); // virtual size
        bytes[section + 12..section + 16].copy_from_slice(&0x1000u32.to_le_bytes()); // virtual address
        bytes[section + 16..section + 20].copy_from_slice(&0x200u32.to_le_bytes()); // raw size
        bytes[section + 20..section + 24].copy_from_slice(&0x200u32.to_le_bytes()); // raw offset
        bytes[0x200 + name_field..0x200 + name_field + 4].copy_from_slice(&0x1100u32.to_le_bytes());
        bytes[0x300..0x300 + dll.len()].copy_from_slice(dll.as_bytes());
        bytes
    }

    #[test]
    fn names_the_games_own_upscalers() {
        let names = ["nvngx_dlss.dll", "libxess.dll", "game.exe"].map(String::from);
        assert_eq!(game_upscalers(&names), ["dlss", "xess"]);
        assert!(game_upscalers(&["game.exe".to_string()]).is_empty());
    }

    #[test]
    fn finds_directx_12_in_imports_and_delay_loads() {
        assert_eq!(imports_d3d12(&program("D3D12.dll", false)), Some(true));
        assert_eq!(imports_d3d12(&program("d3d12.dll", true)), Some(true));
        assert_eq!(imports_d3d12(&program("d3d11.dll", false)), Some(false));
        assert_eq!(imports_d3d12(b"not a program"), None);
    }

    #[test]
    fn a_second_try_at_turning_it_off_leaves_the_games_own_files() {
        let dir = std::env::temp_dir().join(format!("core-optiscaler-undo-{}", std::process::id()));
        let _ = fs::remove_dir_all(&dir);
        fs::create_dir_all(&dir).unwrap();
        // dxgi.dll was the game's, set aside and already put back; nvngx.dll is still OptiScaler's with its backup.
        fs::write(dir.join("dxgi.dll"), b"game").unwrap();
        fs::write(dir.join("nvngx.dll"), b"opti").unwrap();
        fs::write(dir.join(format!("nvngx.dll{BACKUP}")), b"game nvngx").unwrap();
        fs::write(dir.join("OptiScaler.dll"), b"opti").unwrap();
        let manifest = Manifest { version: "v".into(), files: vec!["dxgi.dll".into(), "nvngx.dll".into(), "OptiScaler.dll".into()],
            backups: vec!["dxgi.dll".into(), "nvngx.dll".into()], proven: false };
        undo(&dir, &manifest).unwrap();
        assert_eq!(fs::read(dir.join("dxgi.dll")).unwrap(), b"game");
        assert_eq!(fs::read(dir.join("nvngx.dll")).unwrap(), b"game nvngx");
        assert!(!dir.join("OptiScaler.dll").exists());
        let _ = fs::remove_dir_all(&dir);
    }

    #[test]
    fn paths_stay_inside() {
        assert!(safe(Path::new("D3D12_Optiscaler/D3D12Core.dll")));
        assert!(!safe(Path::new("../evil.dll")));
        assert!(!safe(Path::new("")));
    }

    /// The runtimes frame generation needs, where v0.9.5 has them and where its main branch moves them (OptiScaler/).
    #[test]
    fn the_runtimes_of_a_release_are_copied() {
        let release = std::env::temp_dir().join(format!("core-opti-{}", std::process::id()));
        let _ = fs::remove_dir_all(&release);
        let names = ["OptiScaler.dll", "OptiScaler.ini", "amd_fidelityfx_dx12.dll", "amd_fidelityfx_framegeneration_dx12.dll", "libxess_fg.dll", "OptiScaler/libxell.dll",
            "OptiScaler/D3D12_OptiScaler/D3D12Core.dll", "Licenses/XeSS_LICENSE.txt", "setup_windows.bat"];
        for name in names {
            fs::create_dir_all(release.join(name).parent().unwrap()).unwrap();
            fs::write(release.join(name), "x").unwrap();
        }
        let mut found: Vec<String> = release_files(&release, false).into_iter().map(|(_, target)| target.to_string_lossy().replace('\\', "/")).collect();
        found.sort();
        // Core 3.5.0: in its own folder, only the DLL the game loads and the settings stay beside the program.
        let mut own: Vec<String> = release_files(&release, true).into_iter().map(|(_, target)| target.to_string_lossy().replace('\\', "/")).collect();
        own.sort();
        fs::remove_dir_all(&release).unwrap();
        assert_eq!(own, ["OptiScaler.ini", "core-optiscaler/OptiScaler/D3D12_OptiScaler/D3D12Core.dll", "core-optiscaler/OptiScaler/libxell.dll",
            "core-optiscaler/amd_fidelityfx_dx12.dll", "core-optiscaler/amd_fidelityfx_framegeneration_dx12.dll", "core-optiscaler/libxess_fg.dll", "dxgi.dll"]);
        assert_eq!(found, ["OptiScaler.ini", "OptiScaler/D3D12_OptiScaler/D3D12Core.dll", "OptiScaler/libxell.dll", "amd_fidelityfx_dx12.dll",
            "amd_fidelityfx_framegeneration_dx12.dll", "dxgi.dll", "libxess_fg.dll"]);
    }
}
