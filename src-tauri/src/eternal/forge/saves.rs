//! Save copies (spec, "Safety"): before Forge changes a game's mods, it copies the game's saves. Where they are
//! comes from Ludusavi's public manifest of save locations (read by Forge itself; Ludusavi needn't be installed).
//! The last 10 copies per game are kept in %LOCALAPPDATA%\Core\Forge\saves; the Saves tab restores one.

use super::places;
use serde::{Deserialize, Serialize};
use std::io::BufRead;
use std::path::{Path, PathBuf};

const MANIFEST_URL: &str = "https://raw.githubusercontent.com/mtkennerly/ludusavi-manifest/master/data/manifest.yaml";
const KEEP: usize = 10;

#[derive(Serialize, Deserialize, Clone, Debug, Default)]
#[serde(default, rename_all = "camelCase")]
pub struct Copy {
    pub id: String,
    pub at: i64,
    pub why: String,
    pub bytes: u64,
    pub files: usize,
    /// Each copied place: where it came from and its folder inside the copy.
    pub places: Vec<(String, String)>,
}

fn manifest_path() -> PathBuf { places::cache().join("ludusavi-manifest.yaml") }

/// Downloads the manifest when it's missing or older than a week.
pub async fn refresh_manifest() {
    let path = manifest_path();
    let fresh = std::fs::metadata(&path).and_then(|meta| meta.modified()).ok().and_then(|time| time.elapsed().ok()).is_some_and(|age| age.as_secs() < 7 * 86_400);
    if fresh { return; }
    let Ok(response) = super::sources::client().get(MANIFEST_URL).timeout(std::time::Duration::from_secs(120)).send().await else { return };
    if !response.status().is_success() { return; }
    let Ok(bytes) = response.bytes().await else { return };
    if bytes.len() < 1024 { return; }
    let _ = std::fs::create_dir_all(places::cache());
    let temporary = path.with_extension("yaml.tmp");
    if std::fs::write(&temporary, &bytes).is_ok() { let _ = std::fs::rename(&temporary, &path); }
}

fn unquote(text: &str) -> String {
    let text = text.trim().trim_end_matches(':').trim();
    let text = text.strip_prefix('"').and_then(|t| t.strip_suffix('"')).or_else(|| text.strip_prefix('\'').and_then(|t| t.strip_suffix('\''))).unwrap_or(text);
    text.replace("''", "'")
}

fn finish_block(block: &mut Vec<String>, appid: u32, wanted_name: &str, found: &mut Option<Vec<String>>, by_name: &mut Option<Vec<String>>) {
    if block.is_empty() { return; }
    let title = unquote(&block[0]).to_lowercase();
    let steam = block.iter().position(|line| line == "  steam:").and_then(|at| block.get(at + 1))
        .and_then(|line| line.trim().strip_prefix("id:")).and_then(|id| id.trim().parse::<u32>().ok());
    if steam == Some(appid) && found.is_none() { *found = Some(block.clone()); }
    else if title == wanted_name && by_name.is_none() { *by_name = Some(block.clone()); }
    block.clear();
}

/// The save paths the manifest lists for a Steam game (Windows, tagged save or untagged), as templates.
fn templates(appid: u32, name: &str) -> Vec<String> {
    let Ok(file) = std::fs::File::open(manifest_path()) else { return Vec::new() };
    let reader = std::io::BufReader::new(file);
    let mut block: Vec<String> = Vec::new();
    let mut found: Option<Vec<String>> = None;
    let mut by_name: Option<Vec<String>> = None;
    let wanted_name = name.to_lowercase();
    for line in reader.lines().map_while(Result::ok) {
        if !line.starts_with(' ') && !line.starts_with('#') && !line.is_empty() && line != "---" {
            finish_block(&mut block, appid, &wanted_name, &mut found, &mut by_name);
            if found.is_some() { break; }
        }
        block.push(line);
    }
    finish_block(&mut block, appid, &wanted_name, &mut found, &mut by_name);
    let Some(block) = found.or(by_name) else { return Vec::new() };
    let mut out = Vec::new();
    let mut in_files = false;
    let mut current: Option<(String, bool, bool)> = None; // template, is save (or untagged), on windows
    let mut tags_seen = false;
    let mut section = "";
    let push = |current: &mut Option<(String, bool, bool)>, tags_seen: bool, out: &mut Vec<String>| {
        if let Some((template, save, windows)) = current.take() { if (save || !tags_seen) && windows { out.push(template); } }
    };
    for line in block.iter().skip(1) {
        let indent = line.len() - line.trim_start().len();
        let trimmed = line.trim();
        if indent == 2 { push(&mut current, tags_seen, &mut out); in_files = trimmed == "files:"; continue; }
        if !in_files { continue; }
        if indent == 4 && trimmed.ends_with(':') {
            push(&mut current, tags_seen, &mut out);
            current = Some((unquote(trimmed), false, true));
            tags_seen = false;
            continue;
        }
        if indent == 4 && trimmed.ends_with("{}") {
            push(&mut current, tags_seen, &mut out);
            out.push(unquote(trimmed.trim_end_matches("{}")));
            continue;
        }
        if indent == 6 { section = if trimmed.starts_with("tags") { "tags" } else if trimmed.starts_with("when") { "when" } else { "" }; continue; }
        if let Some((_, save, windows)) = current.as_mut() {
            if section == "tags" && trimmed.starts_with("- ") { tags_seen = true; if trimmed[2..].trim() == "save" { *save = true; } }
            if section == "when" && trimmed.contains("os:") && !trimmed.contains("windows") { *windows = false; }
        }
    }
    push(&mut current, tags_seen, &mut out);
    out
}

fn known(folder: &str) -> Option<PathBuf> { std::env::var_os(folder).map(PathBuf::from) }

/// A template with Ludusavi's placeholders filled in; None when one can't be.
fn resolve(template: &str, game_dir: &Path, documents: Option<&Path>) -> Option<String> {
    let home = known("USERPROFILE")?;
    let mut text = template.replace('\\', "/");
    let pairs: Vec<(&str, PathBuf)> = vec![
        ("<base>", game_dir.to_path_buf()),
        ("<game>", PathBuf::from(game_dir.file_name()?.to_string_lossy().into_owned())),
        ("<home>", home.clone()),
        ("<winAppData>", known("APPDATA").unwrap_or_else(|| home.join("AppData/Roaming"))),
        ("<winLocalAppData>", known("LOCALAPPDATA").unwrap_or_else(|| home.join("AppData/Local"))),
        ("<winLocalAppDataLow>", home.join("AppData/LocalLow")),
        ("<winDocuments>", documents.map(Path::to_path_buf).unwrap_or_else(|| home.join("Documents"))),
        ("<winPublic>", known("PUBLIC").unwrap_or_else(|| PathBuf::from("C:/Users/Public"))),
        ("<winProgramData>", known("PROGRAMDATA").unwrap_or_else(|| PathBuf::from("C:/ProgramData"))),
        ("<winDir>", known("WINDIR").unwrap_or_else(|| PathBuf::from("C:/Windows"))),
        ("<osUserName>", PathBuf::from(std::env::var("USERNAME").unwrap_or_default())),
        ("<storeUserId>", PathBuf::from("*")),
        ("<storeGameId>", PathBuf::from("*")),
    ];
    for (placeholder, value) in pairs { text = text.replace(placeholder, &value.to_string_lossy().replace('\\', "/")); }
    if text.contains('<') || text.contains("..") { return None; }
    Some(text)
}

fn wildcard(pattern: &str, name: &str) -> bool {
    let (p, n): (Vec<char>, Vec<char>) = (pattern.to_lowercase().chars().collect(), name.to_lowercase().chars().collect());
    let (mut pi, mut ni, mut star, mut mark) = (0usize, 0usize, None::<usize>, 0usize);
    while ni < n.len() {
        if pi < p.len() && (p[pi] == '?' || p[pi] == n[ni]) { pi += 1; ni += 1; }
        else if pi < p.len() && p[pi] == '*' { star = Some(pi); mark = ni; pi += 1; }
        else if let Some(at) = star { pi = at + 1; mark += 1; ni = mark; }
        else { return false; }
    }
    while pi < p.len() && p[pi] == '*' { pi += 1; }
    pi == p.len()
}

/// The paths a resolved template matches (`*` and `**` in any part).
fn expand(path: &str) -> Vec<PathBuf> {
    let parts: Vec<&str> = path.split('/').filter(|part| !part.is_empty()).collect();
    if parts.is_empty() { return Vec::new(); }
    let first = if parts[0].ends_with(':') { PathBuf::from(format!("{}\\", parts[0])) } else { PathBuf::from(parts[0]) };
    let mut current = vec![first];
    for part in parts.iter().skip(1) {
        let mut next = Vec::new();
        for base in &current {
            if *part == "**" {
                next.push(base.clone());
                let mut stack = vec![base.clone()];
                while let Some(dir) = stack.pop() {
                    for entry in std::fs::read_dir(&dir).into_iter().flatten().flatten().take(500) {
                        if entry.file_type().is_ok_and(|kind| kind.is_dir()) { next.push(entry.path()); stack.push(entry.path()); }
                    }
                    if next.len() > 2000 { break; }
                }
            } else if part.contains(['*', '?']) {
                for entry in std::fs::read_dir(base).into_iter().flatten().flatten().take(2000) {
                    if wildcard(part, &entry.file_name().to_string_lossy()) { next.push(entry.path()); }
                }
            } else {
                let path = base.join(part);
                if path.exists() { next.push(path); }
            }
        }
        current = next;
        if current.is_empty() { break; }
    }
    current.into_iter().filter(|path| path.exists()).collect()
}

/// Where this game keeps its saves, from the manifest.
pub fn locations(appid: Option<u32>, name: &str, game_dir: &Path) -> Vec<PathBuf> {
    let Some(appid) = appid else { return Vec::new() };
    let mut out: Vec<PathBuf> = Vec::new();
    // 3.2.0: <winDocuments> read in both Documents folders (Windows' known one, which OneDrive may have moved, where games
    // save, and %USERPROFILE%\Documents); only paths that exist are kept, each once.
    let mut documents: Vec<Option<PathBuf>> = crate::eternal::core_folders::documents_candidates().into_iter().map(Some).collect();
    if documents.is_empty() { documents.push(None); }
    for template in templates(appid, name) {
        for place in &documents {
            let Some(resolved) = resolve(&template, game_dir, place.as_deref()) else { continue };
            for path in expand(&resolved) { if !out.contains(&path) { out.push(path); } }
            if !template.contains("<winDocuments>") { break; }
        }
    }
    out
}

fn copy_tree(from: &Path, to: &Path, count: &mut usize, bytes: &mut u64) -> std::io::Result<()> {
    if from.is_file() {
        if let Some(parent) = to.parent() { std::fs::create_dir_all(parent)?; }
        *bytes += std::fs::copy(from, to)?;
        *count += 1;
        return Ok(());
    }
    std::fs::create_dir_all(to)?;
    for entry in std::fs::read_dir(from)?.flatten() {
        let Ok(kind) = entry.file_type() else { continue };
        if kind.is_symlink() { continue; }
        let _ = copy_tree(&entry.path(), &to.join(entry.file_name()), count, bytes);
        if *bytes > 20 * 1024 * 1024 * 1024 { break; }
    }
    Ok(())
}

fn game_folder(game_id: &str) -> PathBuf { places::saves().join(places::safe_name(&game_id.replace(':', "-"))) }

pub fn list(game_id: &str) -> Vec<Copy> {
    let mut copies: Vec<Copy> = std::fs::read_dir(game_folder(game_id)).into_iter().flatten().flatten()
        .filter_map(|entry| std::fs::read(entry.path().join("copy.json")).ok())
        .filter_map(|bytes| serde_json::from_slice::<Copy>(&bytes).ok()).collect();
    copies.sort_by(|a, b| b.at.cmp(&a.at));
    copies
}

/// Copies the game's saves now. None when the manifest knows no save places for the game, or none exist.
pub fn take(game_id: &str, appid: Option<u32>, name: &str, game_dir: &Path, why: &str) -> Option<Copy> {
    let sources = locations(appid, name, game_dir);
    if sources.is_empty() { return None; }
    let id = format!("{}", places::now());
    let folder = game_folder(game_id).join(&id);
    let mut copy = Copy { id, at: places::now(), why: why.into(), ..Default::default() };
    for (index, source) in sources.iter().enumerate() {
        let inside = format!("{index}");
        let (mut count, mut bytes) = (0usize, 0u64);
        if copy_tree(source, &folder.join(&inside), &mut count, &mut bytes).is_ok() && count > 0 {
            copy.files += count;
            copy.bytes += bytes;
            copy.places.push((source.to_string_lossy().into_owned(), inside));
        }
    }
    if copy.files == 0 { let _ = std::fs::remove_dir_all(&folder); return None; }
    let _ = std::fs::write(folder.join("copy.json"), serde_json::to_vec_pretty(&copy).unwrap_or_default());
    // Only the newest ten are kept. These are copies Forge made itself.
    for old in list(game_id).into_iter().skip(KEEP) {
        let dir = game_folder(game_id).join(&old.id);
        if dir.join("copy.json").is_file() { let _ = std::fs::remove_dir_all(&dir); }
    }
    crate::log::info(&format!("[core] forge: copied {} save file(s) for {name} ({why})", copy.files));
    Some(copy)
}

/// Puts a copy back, after taking a fresh copy of what's there now.
pub fn restore(game_id: &str, appid: Option<u32>, name: &str, game_dir: &Path, copy_id: &str) -> Result<usize, String> {
    if copy_id.contains(['\\', '/', '.']) { return Err("That copy isn't Forge's".into()); }
    let folder = game_folder(game_id).join(copy_id);
    let copy: Copy = std::fs::read(folder.join("copy.json")).ok().and_then(|bytes| serde_json::from_slice(&bytes).ok()).ok_or("That copy isn't there any more")?;
    let _ = take(game_id, appid, name, game_dir, "before a restore");
    let mut restored = 0;
    for (source, inside) in &copy.places {
        let (mut count, mut bytes) = (0usize, 0u64);
        let from = folder.join(inside);
        let to = PathBuf::from(source);
        copy_tree(&from, &to, &mut count, &mut bytes).map_err(|error| error.to_string())?;
        restored += count;
    }
    Ok(restored)
}

/// Copies past the newest three (for Free up space), with their sizes.
pub fn spare(game_id: &str) -> Vec<(PathBuf, u64)> {
    list(game_id).into_iter().skip(3).map(|copy| (game_folder(game_id).join(&copy.id), copy.bytes)).collect()
}
