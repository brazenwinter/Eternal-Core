//! Core 3.1.0 (review A6, "X on the Steam Controller opens Steam's keyboard"): outside a game, Steam drives the Steam
//! Controller with its Desktop layout, and that layout binds face buttons to Steam's own actions (X shows Steam's keyboard), not
//! keys, so Core has nothing to filter (steam_echo.rs drops keys and clicks only).
//!
//! What Core does:
//! - **Spots it** (`status`, read only): his saved Desktop layouts in `steamapps\common\Steam Controller Configs\<account>\config\`
//!   (a folder whose name has "desktop" in it), else Steam's own default Desktop templates in `controller_base\templates`
//!   (a file name with "desktop" in it), parsed with Core Control's KeyValues reader (control/layouts.rs). A face button whose
//!   binding is a `controller_action` (Steam's own action) is named, and Settings › Controllers says how to unbind it in Steam.
//! - **A quiet Desktop layout while Gaming Mode is on** (his choice): in his own saved Desktop layout file only, the face buttons
//!   bound to Steam actions are taken out (an input Steam leaves out is unbound), so the trackpads, the mouse and everything else
//!   stay as he set them. Done the way home_keys.rs treats localconfig.vdf: only while Steam is closed (Steam rewrites its files
//!   as it closes and reads them as it starts), his file copied to `<file>.core-backup` first and that copy kept, a temp file and a
//!   rename. When Gaming Mode is off or Core is removed, his file comes back from the copy, but only while the file is still
//!   exactly what Core wrote: a change he (or Steam) made since stays his. What Core owes back is kept in
//!   `%LOCALAPPDATA%\Core\Shortcuts\steam-desktop.json` (settings_guard's rules).
//! - **What it leaves alone**: Steam's own templates (shared by every account and replaced by Steam's updates) are never written.
//!   With no saved Desktop layout of his own, Core only says how to unbind X and Y in Steam. Steam's window is never brought up:
//!   Steam is closed and started again only by his press ("Restart Steam quietly"), in the background, as for Home's switches.
//!
//! Every step is logged with `[core:steam-desktop]`; the account folder's number is never logged.

use crate::eternal::control::layouts::{parse, Node};
use serde::{Deserialize, Serialize};
use std::path::{Path, PathBuf};
use std::sync::Mutex;

/// Face buttons in Steam's layout files, with the words Core uses for them.
const FACE: [(&str, &str); 4] = [("button_a", "A"), ("button_b", "B"), ("button_x", "X"), ("button_y", "Y")];

/// One face button bound to a Steam action.
#[derive(Serialize, Clone, Debug, PartialEq, Eq)]
#[serde(rename_all = "camelCase")]
pub struct Bound { pub button: String, pub action: String }

/// What the Settings row shows.
#[derive(Serialize, Clone, Debug, PartialEq, Default)]
#[serde(rename_all = "camelCase")]
pub struct Status {
    pub steam_installed: bool,
    pub steam_running: bool,
    /// Gaming Mode is on, so Core keeps its quiet layout.
    pub active: bool,
    /// Face buttons bound to Steam actions in the Desktop layout in use now (his saved one, else Steam's default).
    pub bound: Vec<Bound>,
    /// "his" (a saved Desktop layout of his), "steam" (Steam's own default), "none" (none found).
    pub source: String,
    /// Core's quiet layout is in place now.
    pub quiet: bool,
    /// Core would quiet his layout but waits for Steam to close.
    pub waiting_for_steam: bool,
}

// ——— Reading ———

/// Pure: the face buttons bound to Steam actions in a layout's text ("controller_action SHOW_KEYBOARD" → X, SHOW_KEYBOARD).
pub fn steam_bound(text: &str) -> Vec<Bound> {
    let Some(root) = parse(text) else { return Vec::new() };
    let mappings = root.get("controller_mappings").unwrap_or(&root);
    let mut out: Vec<Bound> = Vec::new();
    for group in mappings.all("group") {
        let Some(inputs) = group.get("inputs") else { continue };
        for (input, word) in FACE {
            let Some(node) = inputs.get(input) else { continue };
            for line in bindings(node) {
                if let Some(action) = steam_action(&line) {
                    if !out.iter().any(|b| b.button == word && b.action == action) { out.push(Bound { button: word.into(), action }); }
                }
            }
        }
    }
    out.sort_by(|a, b| a.button.cmp(&b.button));
    out
}

/// Every binding line under one input.
fn bindings(input: &Node) -> Vec<String> {
    let Some(activators) = input.get("activators") else { return Vec::new() };
    activators.entries().iter().flat_map(|(_, node)| node.get("bindings").map(|b| b.all("binding").filter_map(Node::text).map(str::to_owned).collect::<Vec<_>>())
        .unwrap_or_default()).collect()
}

/// Pure: the Steam action a binding line runs, if it is one ("controller_action SHOW_KEYBOARD, Keyboard" → SHOW_KEYBOARD).
pub fn steam_action(line: &str) -> Option<String> {
    let main = line.split(',').next()?.trim();
    let mut words = main.split_whitespace();
    if !words.next()?.eq_ignore_ascii_case("controller_action") { return None; }
    Some(words.next().unwrap_or("STEAM").to_ascii_uppercase())
}

// ——— Writing: the face buttons' Steam actions taken out, nothing else ———

/// A quoted or bare word, or a brace, with where it is in the text.
#[derive(Debug)]
struct Token { text: String, brace: Option<char>, start: usize, end: usize }

fn tokens(text: &str) -> Vec<Token> {
    let bytes = text.as_bytes();
    let mut out = Vec::new();
    let mut i = 0;
    while i < bytes.len() {
        let c = bytes[i];
        if c.is_ascii_whitespace() { i += 1; continue; }
        if c == b'/' && bytes.get(i + 1) == Some(&b'/') { while i < bytes.len() && bytes[i] != b'\n' { i += 1; } continue; }
        if c == b'{' || c == b'}' { out.push(Token { text: String::new(), brace: Some(c as char), start: i, end: i + 1 }); i += 1; continue; }
        let start = i;
        let word = if c == b'"' {
            i += 1;
            while i < bytes.len() && bytes[i] != b'"' { if bytes[i] == b'\\' { i += 1; } i += 1; }
            let quoted = text.get(start + 1..i.min(bytes.len())).unwrap_or_default().to_owned();
            i += 1;
            quoted
        } else {
            while i < bytes.len() && !bytes[i].is_ascii_whitespace() && bytes[i] != b'{' && bytes[i] != b'}' && bytes[i] != b'"' { i += 1; }
            text.get(start..i).unwrap_or_default().to_owned()
        };
        out.push(Token { text: word, brace: None, start, end: i.min(bytes.len()) });
    }
    out
}

/// Pure: the layout with every face-button input whose bindings are all Steam actions taken out (an input Steam leaves out is
/// unbound). Returns the new text and the buttons taken out; None when nothing needs to change or the file can't be read.
pub fn quiet_text(text: &str) -> Option<(String, Vec<Bound>)> {
    let bound = steam_bound(text);
    if bound.is_empty() { return None; }
    let list = tokens(text);
    // Walk the tokens keeping the path of block names; an input block "button_x" under "inputs" is a candidate.
    let mut path: Vec<String> = Vec::new();
    let mut opens: Vec<usize> = Vec::new(); // token index of each open block's name
    let mut cuts: Vec<(usize, usize)> = Vec::new();
    let mut pending: Option<usize> = None;
    let mut i = 0;
    while i < list.len() {
        let token = &list[i];
        match token.brace {
            Some('{') => {
                let name = pending.map(|at| list[at].text.to_ascii_lowercase()).unwrap_or_default();
                path.push(name);
                opens.push(pending.unwrap_or(i));
                pending = None;
            }
            Some(_) => {
                let name = path.pop().unwrap_or_default();
                let opened = opens.pop().unwrap_or(i);
                let parent = path.last().map(String::as_str).unwrap_or("");
                if parent == "inputs" && FACE.iter().any(|(input, _)| *input == name) {
                    let block = text.get(list[opened].start..token.end).unwrap_or_default();
                    let lines = block_bindings(block);
                    if !lines.is_empty() && lines.iter().all(|line| steam_action(line).is_some()) { cuts.push((list[opened].start, token.end)); }
                }
            }
            None => {
                // A key followed by a value is a pair; a key followed by "{" opens a block.
                if list.get(i + 1).is_some_and(|next| next.brace == Some('{')) { pending = Some(i); }
                else if list.get(i + 1).is_some_and(|next| next.brace.is_none()) { i += 1; }
            }
        }
        i += 1;
    }
    if !path.is_empty() || cuts.is_empty() { return None; }
    let mut next = text.to_owned();
    for (start, end) in cuts.iter().rev() {
        // Take the whole lines the block sits on, so no empty line or stray indent is left.
        let line_start = next[..*start].rfind('\n').map_or(0, |at| at + 1);
        let only_space_before = next[line_start..*start].trim().is_empty();
        let from = if only_space_before { line_start } else { *start };
        let line_end = next[*end..].find('\n').map_or(next.len(), |at| end + at + 1);
        let only_space_after = next[*end..line_end].trim().is_empty();
        let to = if only_space_after { line_end } else { *end };
        next.replace_range(from..to, "");
    }
    let taken: Vec<Bound> = bound.into_iter().filter(|b| !steam_bound(&next).contains(b)).collect();
    (!taken.is_empty() && parse(&next).is_some()).then_some((next, taken))
}

fn block_bindings(block: &str) -> Vec<String> {
    let wrapped = format!("\"root\" {{ {block} }}");
    let Some(root) = parse(&wrapped) else { return Vec::new() };
    let root = root.get("root").unwrap_or(&root);
    root.entries().iter().flat_map(|(_, node)| bindings(node)).collect()
}

// ——— Files ———

/// One file Core quieted: where, and a hash of what Core wrote (so a later change of his is never undone).
#[derive(Serialize, Deserialize, Clone, Debug, PartialEq, Default)]
#[serde(rename_all = "camelCase", default)]
pub struct Quieted { pub file: String, pub written: u64 }

#[derive(Serialize, Deserialize, Clone, Debug, PartialEq, Default)]
#[serde(rename_all = "camelCase", default)]
struct Owed { files: Vec<Quieted> }

/// FNV-1a over the text, for "is this still what Core wrote".
pub fn hash(text: &str) -> u64 {
    text.bytes().fold(0xcbf2_9ce4_8422_2325u64, |h, b| (h ^ u64::from(b)).wrapping_mul(0x0100_0000_01b3))
}

fn steam_root() -> Option<PathBuf> { crate::library::steam::steam_client()?.parent().map(PathBuf::from) }

/// His saved Desktop layouts: `Steam Controller Configs\<account>\config\<a folder with "desktop" in its name>\*.vdf`.
fn his_desktop_files(root: &Path) -> Vec<PathBuf> {
    let base = root.join("steamapps").join("common").join("Steam Controller Configs");
    let mut out = Vec::new();
    let Ok(accounts) = std::fs::read_dir(&base) else { return out };
    for account in accounts.flatten() {
        let Ok(folders) = std::fs::read_dir(account.path().join("config")) else { continue };
        for folder in folders.flatten() {
            let name = folder.file_name().to_string_lossy().to_ascii_lowercase();
            if !folder.path().is_dir() || !name.contains("desktop") { continue; }
            let Ok(files) = std::fs::read_dir(folder.path()) else { continue };
            for file in files.flatten() {
                let path = file.path();
                if path.extension().and_then(|e| e.to_str()).is_some_and(|e| e.eq_ignore_ascii_case("vdf")) && out.len() < 32 { out.push(path); }
            }
        }
    }
    out.sort();
    out
}

/// Steam's own default Desktop templates (read only, never written).
fn steam_desktop_templates(root: &Path) -> Vec<PathBuf> {
    let Ok(files) = std::fs::read_dir(root.join("controller_base").join("templates")) else { return Vec::new() };
    let mut out: Vec<PathBuf> = files.flatten().map(|f| f.path()).filter(|path| {
        let name = path.file_name().and_then(|n| n.to_str()).unwrap_or_default().to_ascii_lowercase();
        name.ends_with(".vdf") && name.contains("desktop")
    }).collect();
    out.sort();
    out.truncate(32);
    out
}

fn owed_path() -> Option<PathBuf> {
    std::env::var_os("LOCALAPPDATA").map(|root| PathBuf::from(root).join("Core").join("Shortcuts").join("steam-desktop.json"))
}
fn load_owed() -> Owed {
    owed_path().and_then(|path| std::fs::read_to_string(path).ok()).and_then(|text| serde_json::from_str(&text).ok()).unwrap_or_default()
}
/// settings_guard's rules: loaded first by the caller, a temp file and a rename, the last copy kept.
fn save_owed(owed: &Owed) {
    let Some(path) = owed_path() else { return };
    let _ = std::fs::create_dir_all(path.parent().unwrap_or(&path));
    let Ok(text) = serde_json::to_string_pretty(owed) else { return };
    if path.exists() { let _ = std::fs::copy(&path, path.with_extension("json.bak")); }
    let temporary = path.with_extension("json.tmp");
    if std::fs::write(&temporary, text).is_ok() { let _ = std::fs::rename(&temporary, &path); }
}

fn backup_of(path: &Path) -> PathBuf {
    let mut name = path.file_name().map(|n| n.to_os_string()).unwrap_or_default();
    name.push(".core-backup");
    path.with_file_name(name)
}

/// The file rewritten through a temp file. False if anything failed.
fn write(path: &Path, text: &str) -> bool {
    let mut name = path.file_name().map(|n| n.to_os_string()).unwrap_or_default();
    name.push(".core-tmp");
    let temporary = path.with_file_name(name);
    std::fs::write(&temporary, text).is_ok() && std::fs::rename(&temporary, path).is_ok()
}

/// The words for a file in the log: its folder and name, never the account's number.
fn shown(path: &Path) -> String {
    let folder = path.parent().and_then(|p| p.file_name()).map(|n| n.to_string_lossy().into_owned()).unwrap_or_default();
    let name = path.file_name().map(|n| n.to_string_lossy().into_owned()).unwrap_or_default();
    format!("{folder}\\{name}")
}

static BUSY: Mutex<()> = Mutex::new(());

/// Quiet his saved Desktop layouts (Steam closed). Returns the log's lines.
fn quiet(owed: &mut Owed, root: &Path) -> Vec<String> {
    let mut said = Vec::new();
    for path in his_desktop_files(root) {
        let file = path.to_string_lossy().into_owned();
        let Ok(text) = std::fs::read_to_string(&path) else { continue };
        let known = owed.files.iter().position(|q| q.file == file);
        if known.is_some_and(|at| owed.files[at].written == hash(&text)) { continue; } // still Core's quiet layout
        let Some((next, taken)) = quiet_text(&text) else {
            // Nothing bound to Steam actions now. If Core had quieted it, it changed since (his edit, or Steam's): it's his.
            if let Some(at) = known { owed.files.remove(at); said.push(format!("{}: changed since Core quieted it, so it stays his (the backup is kept)", shown(&path))); }
            continue;
        };
        // His file as it is now is the copy Core puts back later. An older copy that differs is kept beside it, never lost.
        let backup = backup_of(&path);
        let same = std::fs::read_to_string(&backup).is_ok_and(|old| old == text);
        if !same {
            if backup.exists() {
                let mut older = backup.file_name().map(|n| n.to_os_string()).unwrap_or_default();
                older.push(".previous");
                let _ = std::fs::copy(&backup, backup.with_file_name(older));
            }
            if std::fs::copy(&path, &backup).is_err() {
                said.push(format!("{}: the backup couldn't be made, so his layout stays as it is", shown(&path)));
                continue;
            }
        }
        if !write(&path, &next) { said.push(format!("{}: couldn't be written, so his layout stays as it is", shown(&path))); continue; }
        let record = Quieted { file, written: hash(&next) };
        match known { Some(at) => owed.files[at] = record, None => owed.files.push(record) }
        let words: Vec<String> = taken.iter().map(|b| format!("{} ({})", b.button, b.action)).collect();
        said.push(format!("{}: quiet layout in place, {} unbound; backup kept as {}", shown(&path), words.join(", "),
            backup.file_name().map(|n| n.to_string_lossy().into_owned()).unwrap_or_default()));
    }
    said
}

/// Put his layouts back (Steam closed): only a file still exactly as Core wrote it. Returns the log's lines.
fn put_back_files(owed: &mut Owed) -> Vec<String> {
    let mut said = Vec::new();
    owed.files.retain(|q| {
        let path = PathBuf::from(&q.file);
        let backup = backup_of(&path);
        let Ok(now) = std::fs::read_to_string(&path) else { said.push(format!("{}: gone, nothing to put back", shown(&path))); return false };
        if hash(&now) != q.written {
            said.push(format!("{}: changed since Core quieted it, so it stays as it is now (the backup is kept)", shown(&path)));
            return false;
        }
        let Ok(original) = std::fs::read_to_string(&backup) else { said.push(format!("{}: its backup is missing, left as it is", shown(&path))); return false };
        if write(&path, &original) { said.push(format!("{}: his layout is back (the backup is kept)", shown(&path))); false }
        else { said.push(format!("{}: couldn't be written back yet; Core tries again", shown(&path))); true }
    });
    said
}

/// What's true now (reads only).
pub fn status() -> Status {
    let Some(root) = steam_root() else { return Status { source: "none".into(), ..Status::default() } };
    let running = crate::eternal::steam_tools::steam_running();
    let owed = load_owed();
    let his = his_desktop_files(&root);
    let (source, bound) = if !his.is_empty() {
        let mut bound: Vec<Bound> = Vec::new();
        for path in &his {
            for b in std::fs::read_to_string(path).map(|text| steam_bound(&text)).unwrap_or_default() { if !bound.contains(&b) { bound.push(b); } }
        }
        ("his", bound)
    } else {
        let mut bound: Vec<Bound> = Vec::new();
        for path in steam_desktop_templates(&root) {
            for b in std::fs::read_to_string(&path).map(|text| steam_bound(&text)).unwrap_or_default() { if !bound.contains(&b) { bound.push(b); } }
        }
        (if bound.is_empty() { "none" } else { "steam" }, bound)
    };
    let active = crate::gaming_mode::active();
    Status {
        steam_installed: true, steam_running: running, active, quiet: !owed.files.is_empty(),
        waiting_for_steam: active && running && source == "his" && !bound.is_empty(),
        bound, source: source.into(),
    }
}

/// One check (home_keys.rs's 20 s watch calls it): quiet while Gaming Mode is on, his layout back when it's off. Steam's
/// files only while Steam is closed.
pub fn check(active: bool) {
    let Ok(_guard) = BUSY.try_lock() else { return };
    let Some(root) = steam_root() else { return };
    if crate::eternal::steam_tools::steam_running() { return; }
    let mut owed = load_owed();
    let before = owed.clone();
    let said = if active { quiet(&mut owed, &root) } else { put_back_files(&mut owed) };
    if owed != before { save_owed(&owed); }
    for line in said { crate::log::info(&format!("[core:steam-desktop] {line}")); }
}

/// Core owes a layout back.
pub fn owes() -> bool { !load_owed().files.is_empty() }

/// Core is being removed (home_keys.rs's restore_for_uninstall, with Steam closed): every quieted layout goes back.
pub fn put_back() -> Vec<String> {
    let _guard = BUSY.lock().unwrap_or_else(|e| e.into_inner());
    if crate::eternal::steam_tools::steam_running() { return vec!["Steam is still running, so its Desktop layout waits".into()]; }
    let mut owed = load_owed();
    let before = owed.clone();
    let said = put_back_files(&mut owed);
    if owed != before { save_owed(&owed); }
    said.into_iter().map(|line| format!("[core:steam-desktop] {line}")).collect()
}

/// The Settings row: what's true now (one line in the log when he looks).
#[tauri::command]
pub async fn steam_desktop_status() -> Status {
    tauri::async_runtime::spawn_blocking(|| {
        let now = status();
        let words: Vec<String> = now.bound.iter().map(|b| format!("{} {}", b.button, b.action)).collect();
        crate::log::info(&format!("[core:steam-desktop] status: {} layout, {} bound to Steam actions{}{}", now.source,
            if words.is_empty() { "nothing".into() } else { words.join(", ") }, if now.quiet { ", Core's quiet layout in place" } else { "" },
            if now.waiting_for_steam { ", waiting for Steam to close" } else { "" }));
        now
    }).await.unwrap_or_default()
}

/// His press ("Restart Steam quietly"): Steam closes the way it closes itself, the quiet layout goes in, and Steam starts again in
/// the background (never its window).
#[tauri::command]
pub async fn steam_desktop_restart_steam() -> Result<Status, String> {
    tauri::async_runtime::spawn_blocking(|| {
        crate::log::info("[core:steam-desktop] restarting Steam quietly to put the quiet Desktop layout in (his press)");
        crate::eternal::steam_tools::restart(|| check(crate::gaming_mode::active()))?;
        Ok(status())
    }).await.map_err(|e| e.to_string())?
}

#[cfg(test)]
mod tests {
    use super::*;

    const LAYOUT: &str = "\"controller_mappings\"\n{\n\t\"version\"\t\t\"3\"\n\t\"title\"\t\t\"Desktop\"\n\t\"group\"\n\t{\n\t\t\"id\"\t\t\"0\"\n\t\t\"mode\"\t\t\"four_buttons\"\n\t\t\"inputs\"\n\t\t{\n\t\t\t\"button_a\"\n\t\t\t{\n\t\t\t\t\"activators\"\n\t\t\t\t{\n\t\t\t\t\t\"Full_Press\"\n\t\t\t\t\t{\n\t\t\t\t\t\t\"bindings\"\n\t\t\t\t\t\t{\n\t\t\t\t\t\t\t\"binding\"\t\t\"key_press RETURN, Enter\"\n\t\t\t\t\t\t}\n\t\t\t\t\t}\n\t\t\t\t}\n\t\t\t}\n\t\t\t\"button_x\"\n\t\t\t{\n\t\t\t\t\"activators\"\n\t\t\t\t{\n\t\t\t\t\t\"Full_Press\"\n\t\t\t\t\t{\n\t\t\t\t\t\t\"bindings\"\n\t\t\t\t\t\t{\n\t\t\t\t\t\t\t\"binding\"\t\t\"controller_action SHOW_KEYBOARD, Keyboard\"\n\t\t\t\t\t\t}\n\t\t\t\t\t}\n\t\t\t\t}\n\t\t\t}\n\t\t\t\"button_y\"\n\t\t\t{\n\t\t\t\t\"activators\"\n\t\t\t\t{\n\t\t\t\t\t\"Full_Press\"\n\t\t\t\t\t{\n\t\t\t\t\t\t\"bindings\"\n\t\t\t\t\t\t{\n\t\t\t\t\t\t\t\"binding\"\t\t\"controller_action SCREENSHOT\"\n\t\t\t\t\t\t}\n\t\t\t\t\t}\n\t\t\t\t}\n\t\t\t}\n\t\t}\n\t}\n\t\"group\"\n\t{\n\t\t\"id\"\t\t\"1\"\n\t\t\"mode\"\t\t\"absolute_mouse\"\n\t\t\"inputs\"\n\t\t{\n\t\t\t\"click\"\n\t\t\t{\n\t\t\t\t\"activators\"\n\t\t\t\t{\n\t\t\t\t\t\"Full_Press\"\n\t\t\t\t\t{\n\t\t\t\t\t\t\"bindings\"\n\t\t\t\t\t\t{\n\t\t\t\t\t\t\t\"binding\"\t\t\"mouse_button LEFT\"\n\t\t\t\t\t\t}\n\t\t\t\t\t}\n\t\t\t\t}\n\t\t\t}\n\t\t}\n\t}\n\t\"preset\"\n\t{\n\t\t\"id\"\t\t\"0\"\n\t\t\"group_source_bindings\"\n\t\t{\n\t\t\t\"0\"\t\t\"button_diamond active\"\n\t\t\t\"1\"\t\t\"right_trackpad active\"\n\t\t}\n\t}\n}\n";

    #[test]
    fn spots_face_buttons_bound_to_steam_actions() {
        let bound = steam_bound(LAYOUT);
        assert_eq!(bound, vec![Bound { button: "X".into(), action: "SHOW_KEYBOARD".into() }, Bound { button: "Y".into(), action: "SCREENSHOT".into() }]);
        assert_eq!(steam_action("controller_action SHOW_KEYBOARD, Keyboard").as_deref(), Some("SHOW_KEYBOARD"));
        assert_eq!(steam_action("key_press RETURN"), None);
    }

    #[test]
    fn the_quiet_layout_unbinds_only_those_buttons_and_keeps_the_rest() {
        let (quiet, taken) = quiet_text(LAYOUT).expect("changes");
        assert_eq!(taken.len(), 2);
        assert!(steam_bound(&quiet).is_empty());
        assert!(quiet.contains("key_press RETURN"), "A stays his");
        assert!(quiet.contains("mouse_button LEFT"), "the trackpad stays a mouse");
        assert!(quiet.contains("\"preset\""));
        assert!(!quiet.contains("button_x") && !quiet.contains("button_y"));
        assert!(parse(&quiet).is_some());
        assert!(quiet_text(&quiet).is_none(), "already quiet: nothing to write");
        // Windows line endings stay as they were.
        let crlf = LAYOUT.replace('\n', "\r\n");
        let (quiet, _) = quiet_text(&crlf).expect("changes");
        assert!(quiet.contains("\r\n") && !quiet.replace("\r\n", "").contains('\n'));
    }

    #[test]
    fn a_button_with_a_key_and_a_steam_action_is_left_alone() {
        let mixed = LAYOUT.replace("\"controller_action SCREENSHOT\"", "\"controller_action SCREENSHOT\"\n\t\t\t\t\t\t\t\"binding\"\t\t\"key_press F12\"");
        let (quiet, taken) = quiet_text(&mixed).expect("X still changes");
        assert_eq!(taken, vec![Bound { button: "X".into(), action: "SHOW_KEYBOARD".into() }]);
        assert!(quiet.contains("button_y") && quiet.contains("key_press F12"));
    }

    #[test]
    fn nothing_to_do_and_unreadable_files_are_left_alone() {
        assert!(quiet_text("\"controller_mappings\" { \"title\" \"x\" }").is_none());
        assert!(quiet_text("not a layout {").is_none());
        assert_ne!(hash("a"), hash("b"));
        assert_eq!(hash(LAYOUT), hash(&LAYOUT.to_owned()));
    }
}
