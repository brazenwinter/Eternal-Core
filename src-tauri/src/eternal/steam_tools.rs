//! Steam switches Vonn flips himself in Core's Settings (19 Dec 2026). Core never turns either on by
//! itself, and never restarts Steam without his press.
//!
//! - "Let Core run Steam updates": Aster starts and resumes Steam downloads through Steam's own UI
//!   over Chrome DevTools on 127.0.0.1:8080 (steam_update_client.rs), which Steam only opens when an
//!   empty `.cef-enable-remote-debugging` file sits in its folder (Decky Loader uses the same file).
//!   On: Core creates that empty file. Off: Core deletes only that file. Steam reads it at start.
//! - "Keep Steam away from the Wii Remote": Steam's own `controller_blacklist` value in
//!   config/config.vdf (InstallConfigStore › Software › Valve › Steam), a comma-separated list of
//!   `0xVID/0xPID`. Core only adds the DolphinBar's Wii Remote ids, and later removes only the ids
//!   it added, never anyone else's. Steam rewrites config.vdf as it closes, so Core edits it only
//!   while Steam is closed, after a copy to config.vdf.core-backup.

use serde::Serialize;
use std::path::PathBuf;
use std::time::{Duration, Instant};

const MARKER: &str = ".cef-enable-remote-debugging";
pub const WIIMOTE_IDS: [&str; 2] = ["0x057e/0x0306", "0x057e/0x0330"];
const TARGET: [&str; 4] = ["InstallConfigStore", "Software", "Valve", "Steam"];
const KEY: &str = "controller_blacklist";

fn root() -> Option<PathBuf> { crate::library::steam::steam_client()?.parent().map(PathBuf::from) }
pub fn steam_running() -> bool { crate::eternal::procs::running("steam.exe") }

#[derive(Serialize)]
#[serde(rename_all = "camelCase")]
pub struct SteamState {
    pub installed: bool,
    pub running: bool,
    /// The marker file is there (Steam opens its UI connection at its next start).
    pub remote_control: bool,
    /// Which of the Wii Remote ids are in Steam's controller blacklist now.
    pub blacklisted: Vec<String>,
}

pub fn state() -> SteamState {
    let root = root();
    SteamState {
        installed: root.is_some(),
        running: steam_running(),
        remote_control: root.as_ref().is_some_and(|root| root.join(MARKER).is_file()),
        blacklisted: root.and_then(|root| std::fs::read_to_string(root.join("config").join("config.vdf")).ok())
            .map(|text| blacklist(&text).into_iter().filter(|id| WIIMOTE_IDS.contains(&id.as_str())).collect())
            .unwrap_or_default(),
    }
}

/// Creates (on) or deletes (off) the empty marker file in Steam's folder. Nothing else is touched.
pub fn set_remote_control(enabled: bool) -> Result<(), String> {
    let marker = root().ok_or("Steam isn't installed")?.join(MARKER);
    if enabled {
        if marker.is_file() { return Ok(()); }
        std::fs::OpenOptions::new().write(true).create_new(true).open(&marker)
            .map(|_| ()).map_err(|error| format!("Couldn't turn it on: {error}"))
    } else {
        if !marker.is_file() { return Ok(()); }
        std::fs::remove_file(&marker).map_err(|error| format!("Couldn't turn it off: {error}"))
    }
}

/// Closes Steam the way Steam closes itself (`-shutdown`), runs `while_closed`, and starts it again
/// in the background. Only ever called from Vonn's own press.
pub fn restart(while_closed: impl FnOnce()) -> Result<(), String> {
    // Core 3.3.0: neither a move nor an update that needs Steam closed starts in between, and it never starts Steam into one.
    #[cfg(windows)]
    let _permit = crate::aurelia_library::start_permit_here()?;
    let client = match close() {
        Ok(client) => client,
        Err(error) => {
            // Core 3.4.0 (code check N0242): Steam was already asked to close; if it takes longer than the wait, it is
            // started again (quietly) once it does close, instead of staying closed.
            if error == "Steam didn't close" { start_again_once_closed(); }
            return Err(error);
        }
    };
    while_closed();
    std::process::Command::new(&client).arg("-silent").spawn().map(|_| ()).map_err(|error| format!("Couldn't start Steam: {error}"))
}

/// Waits up to three minutes for a slow Steam to finish closing, then starts it again with `-silent` (under the start
/// permit, so never into a move or an update that needs it closed).
fn start_again_once_closed() {
    let Some(client) = crate::library::steam::steam_client() else { return };
    let _ = std::thread::Builder::new().name("core-steam-reopen".into()).spawn(move || {
        let deadline = Instant::now() + Duration::from_secs(180);
        while steam_running() {
            if Instant::now() >= deadline { crate::log::warn("[core:steam] Steam still hasn't closed after 3 minutes; left as it is"); return; }
            std::thread::sleep(Duration::from_secs(1));
        }
        std::thread::sleep(Duration::from_secs(2));
        #[cfg(windows)]
        let Ok(_permit) = crate::aurelia_library::start_permit_here() else {
            crate::log::warn("[core:steam] Steam closed late, but something that needs it closed is running; not started again");
            return;
        };
        match std::process::Command::new(&client).arg("-silent").spawn() {
            Ok(_) => crate::log::info("[core:steam] Steam closed late; started again quietly"),
            Err(error) => crate::log::warn(&format!("[core:steam] Steam closed late and couldn't start again: {error}")),
        }
    });
}

/// Closes Steam the way Steam closes itself (`-shutdown`) and waits for it; Steam's own program path back. Core 3.0.0:
/// the uninstall runs as administrator and must not start Steam again itself (Steam would then run as administrator);
/// Setup's own window, which isn't, starts it.
pub fn close() -> Result<PathBuf, String> {
    let client = crate::library::steam::steam_client().ok_or("Steam isn't installed")?;
    if steam_running() {
        // Core 3.3.0: never with a game running or suspended, nor for two minutes after one closed, whoever asks.
        if let Some(why) = super::aster_guards::steam_must_stay() { return Err(why.into()); }
        std::process::Command::new(&client).arg("-shutdown").spawn().map_err(|error| format!("Couldn't close Steam: {error}"))?;
        let deadline = Instant::now() + Duration::from_secs(45);
        while steam_running() {
            if Instant::now() >= deadline { return Err("Steam didn't close".into()); }
            std::thread::sleep(Duration::from_millis(500));
        }
        // Steam writes its config files as it goes; give it a moment after the process ends.
        std::thread::sleep(Duration::from_secs(2));
    }
    Ok(client)
}

/// The ids in Steam's controller blacklist.
fn blacklist(text: &str) -> Vec<String> {
    text.lines().find_map(|line| {
        let tokens = quoted(line);
        (tokens.len() == 2 && tokens[0].eq_ignore_ascii_case(KEY)).then(|| tokens[1].clone())
    }).map(|value| value.split(',').map(|id| id.trim().to_ascii_lowercase()).filter(|id| !id.is_empty()).collect())
        .unwrap_or_default()
}

/// The quoted tokens of a VDF line.
fn quoted(line: &str) -> Vec<String> {
    let mut tokens = Vec::new();
    let mut chars = line.trim().chars();
    while let Some(ch) = chars.next() {
        if ch != '"' { continue; }
        let mut token = String::new();
        let mut escaped = false;
        for ch in chars.by_ref() {
            if escaped { token.push(ch); escaped = false; }
            else if ch == '\\' { token.push(ch); escaped = true; }
            else if ch == '"' { break; }
            else { token.push(ch); }
        }
        tokens.push(token);
    }
    tokens
}

/// config.vdf with `ids` added to (or, with `add` false, taken out of) the blacklist value. Every
/// other id, line and character stays as it was. None if the file's shape isn't the one expected.
fn edit(text: &str, ids: &[String], add: bool) -> Option<String> {
    let newline = if text.contains("\r\n") { "\r\n" } else { "\n" };
    let mut lines: Vec<String> = text.split(newline).map(str::to_owned).collect();
    if let Some(at) = lines.iter().position(|line| { let t = quoted(line); t.len() == 2 && t[0].eq_ignore_ascii_case(KEY) }) {
        let mut current = blacklist(&lines[at]);
        if add { for id in ids { if !current.contains(id) { current.push(id.clone()); } } }
        else { current.retain(|id| !ids.contains(id)); }
        let line = &lines[at];
        let start = line.find('"')?;
        let indent = &line[..start];
        lines[at] = format!("{indent}\"{KEY}\"\t\t\"{}\"", current.join(","));
        return Some(lines.join(newline));
    }
    if !add { return Some(text.to_owned()); }
    // No blacklist yet: add the value as the first line of the Steam block.
    let mut path: Vec<String> = Vec::new();
    let mut pending: Option<String> = None;
    for index in 0..lines.len() {
        let trimmed = lines[index].trim();
        if trimmed == "{" {
            path.push(pending.take().unwrap_or_default());
            if path.len() == TARGET.len() && path.iter().zip(TARGET).all(|(a, b)| a.eq_ignore_ascii_case(b)) {
                let indent: String = lines[index].chars().take_while(|ch| ch.is_whitespace()).collect();
                lines.insert(index + 1, format!("{indent}\t\"{KEY}\"\t\t\"{}\"", ids.join(",")));
                return Some(lines.join(newline));
            }
        } else if trimmed == "}" {
            path.pop()?;
        } else if trimmed.starts_with('"') {
            let tokens = quoted(trimmed);
            pending = (tokens.len() == 1).then(|| tokens[0].clone());
        }
    }
    None
}

/// Adds (or removes) the Wii Remote ids in Steam's blacklist. Steam must be closed. Returns the ids
/// Core changed, so it can later take out exactly those.
pub fn set_blacklist(ids: &[String], add: bool) -> Result<Vec<String>, String> {
    if steam_running() { return Err("Close Steam first".into()); }
    let ids: Vec<String> = ids.iter().map(|id| id.to_ascii_lowercase()).filter(|id| WIIMOTE_IDS.contains(&id.as_str())).collect();
    let config = root().ok_or("Steam isn't installed")?.join("config").join("config.vdf");
    let text = std::fs::read_to_string(&config).map_err(|_| "Couldn't read Steam's settings")?;
    let before = blacklist(&text);
    let changed: Vec<String> = ids.into_iter().filter(|id| before.contains(id) != add).collect();
    if changed.is_empty() { return Ok(Vec::new()); }
    let next = edit(&text, &changed, add).ok_or("Steam's settings file isn't laid out as expected, so Core left it alone")?;
    std::fs::copy(&config, config.with_extension("vdf.core-backup")).map_err(|_| "Couldn't back up Steam's settings")?;
    let temporary = config.with_extension("vdf.core-tmp");
    std::fs::write(&temporary, next).map_err(|_| "Couldn't write Steam's settings")?;
    std::fs::rename(&temporary, &config).map_err(|_| "Couldn't write Steam's settings")?;
    crate::log::info(&format!("[core] steam: controller_blacklist {} {}", if add { "added" } else { "removed" }, changed.join(",")));
    Ok(changed)
}

#[cfg(test)]
mod tests {
    use super::*;

    const CONFIG: &str = "\"InstallConfigStore\"\n{\n\t\"Software\"\n\t{\n\t\t\"Valve\"\n\t\t{\n\t\t\t\"Steam\"\n\t\t\t{\n\t\t\t\t\"AutoUpdateWindowEnabled\"\t\t\"0\"\n\t\t\t\t\"Accounts\"\n\t\t\t\t{\n\t\t\t\t}\n\t\t\t}\n\t\t}\n\t}\n}\n";

    #[test]
    fn adds_the_value_to_the_steam_block() {
        let ids = vec![WIIMOTE_IDS[0].to_string()];
        let next = edit(CONFIG, &ids, true).unwrap();
        assert!(next.contains("\t\t\t\t\"controller_blacklist\"\t\t\"0x057e/0x0306\"\n\t\t\t\t\"AutoUpdateWindowEnabled\""));
        assert_eq!(blacklist(&next), ids);
        assert_eq!(next.lines().count(), CONFIG.lines().count() + 1);
    }

    #[test]
    fn keeps_other_entries_and_removes_only_its_own() {
        let text = CONFIG.replace("\"AutoUpdateWindowEnabled\"", "\"controller_blacklist\"\t\t\"0x28de/0x1142\"\n\t\t\t\t\"AutoUpdateWindowEnabled\"");
        let ids: Vec<String> = WIIMOTE_IDS.iter().map(|id| id.to_string()).collect();
        let added = edit(&text, &ids, true).unwrap();
        assert_eq!(blacklist(&added), vec!["0x28de/0x1142", "0x057e/0x0306", "0x057e/0x0330"]);
        let removed = edit(&added, &ids, false).unwrap();
        assert_eq!(blacklist(&removed), vec!["0x28de/0x1142"]);
    }

    #[test]
    fn leaves_an_unexpected_file_alone() {
        assert!(edit("\"Other\"\n{\n}\n", &[WIIMOTE_IDS[0].to_string()], true).is_none());
    }
}
