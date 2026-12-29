//! Load order (spec, "Load order and clashes"). Bethesda games: the plugin list, written to the game's
//! Plugins.txt, sorted with LOOT's public masterlist and each plugin's own masters. Every other game: the mod list
//! order is the clash order, and a mod lower in the list wins (deploy.rs).

use super::places;
use super::rules;
use super::store::{GameRec, Plugin};
use std::collections::{BTreeMap, HashMap, HashSet};
use std::path::{Path, PathBuf};

fn is_plugin(name: &str) -> bool {
    let lower = name.to_lowercase();
    lower.ends_with(".esp") || lower.ends_with(".esm") || lower.ends_with(".esl")
}

/// Plugins the enabled mods put in Data (top level only), with the staged file each comes from.
fn enabled_plugins(game: &GameRec) -> Vec<(String, PathBuf)> {
    let enabled = game.enabled();
    plugins_of(game, |id| enabled.iter().any(|on| on == id))
}

/// Core 3.4.0 (code check notes N0093, N1288): the plugins of every installed mod, on or off.
fn installed_plugins(game: &GameRec) -> Vec<(String, PathBuf)> { plugins_of(game, |_| true) }

/// The names of the plugins the enabled mods bring (what Plugins.txt and the page list).
pub fn enabled_names(game: &GameRec) -> HashSet<String> { enabled_plugins(game).into_iter().map(|(name, _)| name.to_lowercase()).collect() }

fn plugins_of(game: &GameRec, wanted: impl Fn(&str) -> bool) -> Vec<(String, PathBuf)> {
    let staging = game.staging();
    let mut out: Vec<(String, PathBuf)> = Vec::new();
    for entry in game.mods.iter().filter(|entry| wanted(&entry.id)) {
        for file in &entry.files {
            let parts: Vec<&str> = file.rel.split('/').collect();
            if parts.len() == 2 && parts[0].eq_ignore_ascii_case("data") && is_plugin(parts[1]) && !out.iter().any(|(name, _)| name.eq_ignore_ascii_case(parts[1])) {
                out.push((parts[1].to_owned(), places::join(&staging.join(&entry.staged), &file.rel)));
            }
        }
    }
    out
}

/// Keeps `game.plugins` in step with the mods: new plugins of enabled mods on, at the end; a plugin goes only with its
/// mod. Core 3.4.0 (notes N0093, N1288): a mod switched off (or another profile) keeps its plugins' place and on/off
/// state, so its plugins come back where they were; Plugins.txt lists only the enabled ones.
pub fn sync(game: &mut GameRec) {
    let installed = installed_plugins(game);
    game.plugins.retain(|plugin| installed.iter().any(|(name, _)| name.eq_ignore_ascii_case(&plugin.name)));
    let present = enabled_plugins(game);
    for (name, _) in present {
        if !game.plugins.iter().any(|plugin| plugin.name.eq_ignore_ascii_case(&name)) { game.plugins.push(Plugin { name, on: true }); }
    }
}

fn plugins_txt(folder: &str) -> Option<PathBuf> {
    let local = std::env::var_os("LOCALAPPDATA").map(PathBuf::from)?;
    let dir = local.join(folder);
    for name in ["Plugins.txt", "plugins.txt"] { if dir.join(name).is_file() { return Some(dir.join(name)); } }
    Some(dir.join("Plugins.txt"))
}

/// Starred style ("*Name.esp" when active) for the newer games; the older ones list only what's active.
fn starred(appid: Option<u32>) -> bool { matches!(appid, Some(489830 | 377160 | 1716740)) }

/// Writes Plugins.txt: the player's own lines kept where they are, Forge's plugins after them in Forge's order.
pub fn write(game: &mut GameRec) -> Result<(), String> {
    let Some(curated) = rules::curated(game.appid) else { return Ok(()) };
    let Some(folder) = curated.plugins_folder else { return Ok(()) };
    sync(game);
    let Some(path) = plugins_txt(folder) else { return Ok(()) };
    let ours: HashSet<String> = game.mods.iter().flat_map(|entry| entry.files.iter())
        .filter_map(|file| file.rel.split('/').nth(1).filter(|name| is_plugin(name) && file.rel.split('/').count() == 2).map(str::to_lowercase)).collect();
    // Core 3.4.0 (code check note N0094): only "not there" counts as empty; a file that can't be read now (held by the
    // game or a launcher) is left alone, and lines in another code page are kept byte for byte.
    let raw = match std::fs::read(&path) {
        Ok(bytes) => bytes,
        Err(error) if error.kind() == std::io::ErrorKind::NotFound => Vec::new(),
        Err(error) => return Err(format!("Plugins.txt couldn't be read, so it wasn't changed: {error}")),
    };
    let existing_lines: Vec<Vec<u8>> = raw.split(|byte| *byte == b'\n').map(|line| line.strip_suffix(b"\r").unwrap_or(line).to_vec()).filter(|line| !line.is_empty()).collect();
    let text_of = |line: &[u8]| String::from_utf8_lossy(line).trim().trim_start_matches('*').to_lowercase();
    let enabled = enabled_names(game);
    if game.plugins.is_empty() && !existing_lines.iter().any(|line| ours.contains(&text_of(line))) { return Ok(()); }
    // A copy of the player's Plugins.txt from before Forge first wrote to it.
    let backup = places::originals(&game.staging()).join("Plugins.txt.before-forge");
    if !backup.exists() && path.is_file() {
        if let Some(parent) = backup.parent() { let _ = std::fs::create_dir_all(parent); }
        let _ = std::fs::copy(&path, &backup);
    }
    let base: HashSet<String> = curated.base_plugins.iter().map(|name| name.to_lowercase()).collect();
    let mut lines: Vec<Vec<u8>> = existing_lines.into_iter().filter(|line| !ours.contains(&text_of(line))).collect();
    let star = starred(game.appid);
    for plugin in &game.plugins {
        if base.contains(&plugin.name.to_lowercase()) || !enabled.contains(&plugin.name.to_lowercase()) { continue; }
        if star { lines.push(format!("{}{}", if plugin.on { "*" } else { "" }, plugin.name).into_bytes()); }
        else if plugin.on { lines.push(plugin.name.clone().into_bytes()); }
    }
    let mut out: Vec<u8> = Vec::new();
    for line in lines { out.extend_from_slice(&line); out.extend_from_slice(b"\r\n"); }
    crate::eternal::safe_files::write_replace(&path, &out).map_err(|error| format!("Plugins.txt: {error}"))
}

/// A plugin's header: (is a master, its masters), from the TES4 record at the top of the file.
fn header(path: &Path) -> (bool, Vec<String>) {
    use std::io::Read;
    let mut head = vec![0u8; 64 * 1024];
    let read = std::fs::File::open(path).and_then(|mut file| file.read(&mut head)).unwrap_or(0);
    head.truncate(read);
    if head.len() < 24 || &head[0..4] != b"TES4" { return (path.to_string_lossy().to_lowercase().ends_with(".esm"), Vec::new()); }
    let size = u32::from_le_bytes([head[4], head[5], head[6], head[7]]) as usize;
    let flags = u32::from_le_bytes([head[8], head[9], head[10], head[11]]);
    // Oblivion's record header is 20 bytes, the later games' 24.
    let start = if head.len() > 24 && &head[20..24] == b"HEDR" { 20 } else { 24 };
    let end = (start + size).min(head.len());
    let mut masters = Vec::new();
    let mut at = start;
    while at + 6 <= end {
        let kind = &head[at..at + 4];
        let length = u16::from_le_bytes([head[at + 4], head[at + 5]]) as usize;
        let data_start = at + 6;
        let data_end = (data_start + length).min(end);
        if kind == b"MAST" {
            let raw = &head[data_start..data_end];
            let text = raw.split(|byte| *byte == 0).next().unwrap_or(raw);
            masters.push(String::from_utf8_lossy(text).into_owned());
        }
        at = data_start + length;
    }
    let lower = path.to_string_lossy().to_lowercase();
    (flags & 0x1 != 0 || lower.ends_with(".esm") || lower.ends_with(".esl"), masters)
}

/// LOOT's "after" rules from its masterlist: plugin → plugins that must load before it.
fn masterlist_rules(text: &str) -> HashMap<String, Vec<String>> {
    let mut rules: HashMap<String, Vec<String>> = HashMap::new();
    let mut current: Option<String> = None;
    let mut in_after = false;
    let unquote = |value: &str| value.trim().trim_matches(['\'', '"']).to_owned();
    let plain = |name: &str| !name.is_empty() && !name.contains(['\\', '*', '(', '[', '|', '^', '$']);
    for line in text.lines() {
        let indent = line.len() - line.trim_start().len();
        let trimmed = line.trim();
        if indent == 2 && trimmed.starts_with("- name:") {
            let name = unquote(&trimmed["- name:".len()..]);
            current = plain(&name).then(|| name.to_lowercase());
            in_after = false;
            continue;
        }
        let Some(plugin) = current.clone() else { continue };
        if indent == 4 && trimmed.starts_with("after:") {
            let rest = trimmed["after:".len()..].trim();
            if rest.starts_with('[') {
                for item in rest.trim_matches(['[', ']']).split(',') {
                    let name = unquote(item);
                    if plain(&name) { rules.entry(plugin.clone()).or_default().push(name.to_lowercase()); }
                }
                in_after = false;
            } else { in_after = true; }
            continue;
        }
        if indent <= 4 { in_after = false; continue; }
        if in_after && trimmed.starts_with("- ") {
            let item = trimmed[2..].trim();
            let name = unquote(item.strip_prefix("name:").unwrap_or(item));
            if plain(&name) { rules.entry(plugin.clone()).or_default().push(name.to_lowercase()); }
        }
    }
    rules
}

/// LOOT's masterlist for a game, downloaded at most once a day and kept in Forge's cache.
pub async fn masterlist(repo: &str) -> Option<String> {
    let path = places::cache().join(format!("loot-{repo}.yaml"));
    let fresh = std::fs::metadata(&path).and_then(|meta| meta.modified()).ok().and_then(|time| time.elapsed().ok()).is_some_and(|age| age.as_secs() < 86_400);
    if !fresh {
        let url = format!("https://raw.githubusercontent.com/loot/{repo}/HEAD/masterlist.yaml");
        if let Ok(response) = super::sources::client().get(&url).send().await {
            if response.status().is_success() {
                if let Ok(bytes) = response.bytes().await {
                    let _ = std::fs::create_dir_all(places::cache());
                    let _ = std::fs::write(&path, &bytes);
                }
            }
        }
    }
    std::fs::read_to_string(&path).ok()
}

/// Sorts the plugin list: masters first, each plugin after its own masters and after what LOOT says it follows,
/// otherwise keeping the order it had.
pub fn sort(game: &mut GameRec, masterlist: Option<&str>) {
    sync(game);
    let staged: HashMap<String, PathBuf> = enabled_plugins(game).into_iter().map(|(name, path)| (name.to_lowercase(), path)).collect();
    let rules = masterlist.map(masterlist_rules).unwrap_or_default();
    let names: Vec<String> = game.plugins.iter().map(|plugin| plugin.name.to_lowercase()).collect();
    let mut info: BTreeMap<String, (bool, Vec<String>)> = BTreeMap::new();
    for name in &names {
        let (master, masters) = staged.get(name).map(|path| header(path)).unwrap_or((name.ends_with(".esm"), Vec::new()));
        let mut before: Vec<String> = masters.into_iter().map(|m| m.to_lowercase()).collect();
        before.extend(rules.get(name).cloned().unwrap_or_default());
        before.retain(|other| names.contains(other) && other != name);
        info.insert(name.clone(), (master, before));
    }
    let mut placed: Vec<String> = Vec::new();
    let mut left: Vec<String> = names.iter().filter(|name| info.get(*name).is_some_and(|(master, _)| *master)).cloned()
        .chain(names.iter().filter(|name| !info.get(*name).is_some_and(|(master, _)| *master)).cloned()).collect();
    // Stable: take the first plugin whose "before" plugins are all placed; a loop of rules takes the first anyway.
    while !left.is_empty() {
        let index = left.iter().position(|name| info.get(name).is_none_or(|(_, before)| before.iter().all(|b| placed.contains(b)))).unwrap_or(0);
        placed.push(left.remove(index));
    }
    let old = std::mem::take(&mut game.plugins);
    for name in placed {
        if let Some(plugin) = old.iter().find(|plugin| plugin.name.to_lowercase() == name) { game.plugins.push(plugin.clone()); }
    }
}

#[cfg(test)]
mod tests {
    use super::*;
    #[test]
    fn reads_loot_after_rules() {
        let text = "plugins:\n  - name: 'B.esp'\n    after:\n      - 'A.esp'\n      - name: 'C.esp'\n  - name: 'D.esp'\n    after: [ 'B.esp' ]\n";
        let rules = masterlist_rules(text);
        assert_eq!(rules.get("b.esp").unwrap(), &vec!["a.esp".to_string(), "c.esp".to_string()]);
        assert_eq!(rules.get("d.esp").unwrap(), &vec!["b.esp".to_string()]);
    }
}
