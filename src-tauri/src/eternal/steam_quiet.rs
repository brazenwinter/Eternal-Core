//! Core 3.2.0 (3.1.0 tour, P3 and P4, board Tour31Steam): Steam stays quiet, and Core picks the moment to make it so.
//!
//! His notes: "Pressing X on steam controller is bringing up steam keyboard" and "Still getting steam notifications and
//! overlay prompts". 3.1.0 could change Steam's files only while Steam was closed, and Steam is never closed on his PC (it
//! starts at sign-in, in the background). This file does three things:
//!
//! 1. **Steam's overlay** (his default, 24 Dec: "overlay fully off, with a switch in Settings to bring it back"): while
//!    Gaming Mode is on, `UserLocalConfigStore › system › EnableGameOverlay` is "0" in every account's localconfig.vdf, so
//!    Shift+Tab, the launch prompt and Steam's in-game notifications (the overlay draws them) are gone. Settings › Library ›
//!    Steam › "Steam's overlay" (`eternal.steamOverlay`) brings it back. What it was before is kept in
//!    `%LOCALAPPDATA%\Core\Shortcuts\steam-quiet.json` (settings_guard's rules) and put back when Gaming Mode is off, the
//!    switch is turned on, or Core is removed, only while it is still Core's "0".
//! 2. **The moment.** Everything Core changes in Steam's files (this overlay, the Home chords in home_keys.rs, the quiet
//!    Desktop layout in steam_desktop.rs) is written only while Steam is closed: at Core's start before Steam is up, or in a
//!    quiet restart Core makes itself, only when all of these hold: Gaming Mode is on, something is still owed, his yes once
//!    (`eternal.steamQuietRestart`, set by his first press of "Restart Steam quietly" or the switch), no game running or
//!    suspended (steam_remote's own test), no download Core drives and nothing written in Steam's download folder in the last
//!    two minutes. One try per Core run; the page says so in a notice. Steam starts again with `-silent`, its window never
//!    comes up (his silent-Steam rule).
//! 3. **The check**: `self_check()` for the tour report's Self-checks ("Steam is quiet": layout, chords, overlay, in-game
//!    notifications, pop-ups hidden, last quiet moment). Every step logs `[core:steam-quiet]`.
//!
//! Stray Steam pop-ups (notification toasts, Special Offers) are steam_silent.rs's: hidden as they show; a game's launch
//! questions, CD keys and agreements are left alone there.

use serde::{Deserialize, Serialize};
use serde_json::{json, Value};
use std::path::{Path, PathBuf};
use std::sync::atomic::{AtomicBool, Ordering};
use std::sync::{Mutex, OnceLock};
use std::time::{Duration, SystemTime};
use tauri::{AppHandle, Emitter, Manager};

const LOG: &str = "[core:steam-quiet]";
const ROOT: &str = "UserLocalConfigStore";
const SYSTEM: &str = "system";
pub const OVERLAY: &str = "EnableGameOverlay";

static APP: OnceLock<AppHandle> = OnceLock::new();
static BUSY: Mutex<()> = Mutex::new(());
/// One automatic quiet restart per Core run.
static TRIED: AtomicBool = AtomicBool::new(false);
/// Said once per run: Core would restart Steam but has no yes yet.
static ASKED: AtomicBool = AtomicBool::new(false);
/// The last quiet moment, for the self-check.
static LAST: Mutex<Option<String>> = Mutex::new(None);

// ——— The overlay switch in localconfig.vdf (nested under UserLocalConfigStore › system) ———————————————————————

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

/// Pure: the value of `key` in the block `UserLocalConfigStore › system` (None: not written).
pub fn system_value(text: &str, key: &str) -> Option<String> {
    let mut path: Vec<String> = Vec::new();
    let mut pending: Option<String> = None;
    for line in text.lines() {
        let trimmed = line.trim();
        if trimmed.starts_with('{') { path.push(pending.take().unwrap_or_default().to_ascii_lowercase()); continue; }
        if trimmed.starts_with('}') { path.pop(); continue; }
        let tokens = quoted(trimmed);
        if tokens.len() == 1 { pending = Some(tokens[0].clone()); continue; }
        if tokens.len() == 2 && path.len() == 2 && path[0] == ROOT.to_ascii_lowercase() && path[1] == SYSTEM && tokens[0].eq_ignore_ascii_case(key) {
            return Some(tokens[1].clone());
        }
    }
    None
}

/// Pure: the file with `key` in `UserLocalConfigStore › system` set to `to` (None: the line taken out). The block is made at
/// the top of the root block when it isn't there. Every other line stays as it was. None if the file isn't laid out as Steam
/// writes it.
pub fn system_set(text: &str, key: &str, to: Option<&str>) -> Option<String> {
    let newline = if text.contains("\r\n") { "\r\n" } else { "\n" };
    let mut lines: Vec<String> = text.split(newline).map(str::to_owned).collect();
    let mut path: Vec<String> = Vec::new();
    let mut pending: Option<String> = None;
    let mut root_open: Option<usize> = None;
    let mut system_open: Option<usize> = None;
    for index in 0..lines.len() {
        let trimmed = lines[index].trim().to_owned();
        if trimmed.starts_with('{') {
            path.push(pending.take().unwrap_or_default().to_ascii_lowercase());
            if path.len() == 1 && path[0] == ROOT.to_ascii_lowercase() { root_open = Some(index); }
            if path.len() == 2 && path[0] == ROOT.to_ascii_lowercase() && path[1] == SYSTEM { system_open = Some(index); }
            continue;
        }
        if trimmed.starts_with('}') {
            // The end of `system` without the key: add it there.
            if path.len() == 2 && system_open.is_some() && path[0] == ROOT.to_ascii_lowercase() && path[1] == SYSTEM {
                let Some(value) = to else { return Some(text.to_owned()) };
                let indent: String = lines[system_open?].chars().take_while(|ch| ch.is_whitespace()).collect();
                lines.insert(index, format!("{indent}\t\"{key}\"\t\t\"{value}\""));
                return Some(lines.join(newline));
            }
            path.pop()?;
            continue;
        }
        let tokens = quoted(&trimmed);
        if tokens.len() == 1 { pending = Some(tokens[0].clone()); continue; }
        if tokens.len() == 2 && path.len() == 2 && path[0] == ROOT.to_ascii_lowercase() && path[1] == SYSTEM && tokens[0].eq_ignore_ascii_case(key) {
            match to {
                Some(value) => {
                    let indent: String = lines[index].chars().take_while(|ch| ch.is_whitespace()).collect();
                    lines[index] = format!("{indent}\"{key}\"\t\t\"{value}\"");
                }
                None => { lines.remove(index); }
            }
            return Some(lines.join(newline));
        }
    }
    let open = root_open?;
    let Some(value) = to else { return Some(text.to_owned()) };
    let indent: String = lines[open].chars().take_while(|ch| ch.is_whitespace()).collect();
    let block = [format!("{indent}\t\"{SYSTEM}\""), format!("{indent}\t{{"), format!("{indent}\t\t\"{key}\"\t\t\"{value}\""), format!("{indent}\t}}")];
    for (n, line) in block.into_iter().enumerate() { lines.insert(open + 1 + n, line); }
    Some(lines.join(newline))
}

/// Pure: the overlay reads on unless written as "0" (Steam's default is on).
pub fn overlay_on(value: Option<&str>) -> bool { value.map(str::trim) != Some("0") }

/// One file whose overlay Core turned off, and what it was (None: not written).
#[derive(Serialize, Deserialize, Clone, Debug, PartialEq, Default)]
#[serde(rename_all = "camelCase", default)]
struct Change { file: String, previous: Option<String> }

#[derive(Serialize, Deserialize, Clone, Debug, PartialEq, Default)]
#[serde(rename_all = "camelCase", default)]
struct Owed { overlay: Vec<Change> }

fn owed_path() -> Option<PathBuf> {
    std::env::var_os("LOCALAPPDATA").map(|root| PathBuf::from(root).join("Core").join("Shortcuts").join("steam-quiet.json"))
}
fn read_owed(path: &Path) -> Option<Owed> {
    std::fs::read_to_string(path).ok().and_then(|text| serde_json::from_str(&text).ok())
}
/// The record, or its last copy when the record itself can't be read (so what Core owes Steam is never forgotten).
fn load_owed() -> Owed {
    let Some(path) = owed_path() else { return Owed::default() };
    read_owed(&path).or_else(|| read_owed(&path.with_extension("json.bak"))).unwrap_or_default()
}
/// settings_guard's rules: loaded first by the caller, a temp file and a rename, the last copy kept (only a copy that
/// reads, so a damaged record never replaces the good last copy).
fn save_owed(owed: &Owed) {
    let Some(path) = owed_path() else { return };
    let _ = std::fs::create_dir_all(path.parent().unwrap_or(&path));
    let Ok(text) = serde_json::to_string_pretty(owed) else { return };
    if read_owed(&path).is_some() { let _ = std::fs::copy(&path, path.with_extension("json.bak")); }
    let temporary = path.with_extension("json.tmp");
    if std::fs::write(&temporary, text).is_ok() { let _ = std::fs::rename(&temporary, &path); }
}

fn steam_root() -> Option<PathBuf> { crate::library::steam::steam_client()?.parent().map(PathBuf::from) }

/// Every account's localconfig.vdf (never logged by name: the folder is the account's number).
fn local_configs(root: &Path) -> Vec<PathBuf> {
    let Ok(entries) = std::fs::read_dir(root.join("userdata")) else { return Vec::new() };
    let mut files: Vec<PathBuf> = entries.flatten().map(|entry| entry.path().join("config").join("localconfig.vdf")).filter(|path| path.is_file()).collect();
    files.sort();
    files
}

/// A backup first (localconfig.vdf.core-backup, as home_keys.rs does), then a temp file and a rename.
fn write_vdf(path: &Path, text: &str) -> bool {
    if std::fs::copy(path, path.with_extension("vdf.core-backup")).is_err() { return false; }
    let temporary = path.with_extension("vdf.core-tmp");
    std::fs::write(&temporary, text).is_ok() && std::fs::rename(&temporary, path).is_ok()
}

// ——— His choices (Core's settings, written by the page) ———————————————————————————————————————————————————

fn eternal_setting(key: &str) -> Option<Value> {
    let app = APP.get()?;
    let state = app.try_state::<crate::store::AppState>()?;
    let user = state.user.lock().unwrap_or_else(|error| error.into_inner());
    user.settings.aster.as_ref()?.get("eternal")?.get(key).cloned()
}
/// Settings › Steam's overlay: off unless he turned it on.
fn overlay_wanted() -> bool { eternal_setting("steamOverlay").and_then(|v| v.as_bool()).unwrap_or(false) }
/// His yes once to quiet restarts.
fn restart_allowed() -> bool { eternal_setting("steamQuietRestart").and_then(|v| v.as_bool()).unwrap_or(false) }

/// Pure: what Core wants for the overlay now: Some("0") to keep it off, None to give back what it owes.
pub fn overlay_target(gaming_mode: bool, overlay_switch_on: bool) -> Option<&'static str> {
    (gaming_mode && !overlay_switch_on).then_some("0")
}

/// The overlay set (or given back) in every account's file. Steam must be closed. Returns the log's lines.
fn overlay_step(owed: &mut Owed, root: &Path, target: Option<&str>) -> Vec<String> {
    let mut said = Vec::new();
    match target {
        Some(value) => {
            let mut changed = 0;
            for file in local_configs(root) {
                let Ok(text) = std::fs::read_to_string(&file) else { continue };
                let before = system_value(&text, OVERLAY);
                if before.as_deref().map(str::trim) == Some(value) { continue; }
                let Some(next) = system_set(&text, OVERLAY, Some(value)) else { said.push("a Steam settings file isn't laid out as expected, so its overlay stays as it was".into()); continue };
                if !write_vdf(&file, &next) { said.push("a Steam settings file couldn't be written, so its overlay stays as it was".into()); continue; }
                let name = file.to_string_lossy().into_owned();
                if !owed.overlay.iter().any(|change| change.file == name) { owed.overlay.push(Change { file: name, previous: before }); }
                changed += 1;
            }
            if changed > 0 { said.push(format!("Steam's overlay off ({changed} account(s); Shift+Tab, its launch prompt and its in-game notifications go with it)")); }
        }
        None => {
            let mut back = 0;
            owed.overlay.retain(|change| {
                let path = PathBuf::from(&change.file);
                // Core 3.4.0: only a file that's gone drops the record; a read that failed (a brief lock) is tried again later.
                let text = match std::fs::read_to_string(&path) {
                    Ok(text) => text,
                    Err(error) => return error.kind() != std::io::ErrorKind::NotFound,
                };
                // Only Core's own "0" goes back; a value he set since stays his.
                if overlay_on(system_value(&text, OVERLAY).as_deref()) { return false; }
                if !overlay_on(change.previous.as_deref()) { return false; }
                match system_set(&text, OVERLAY, change.previous.as_deref()) {
                    Some(next) if write_vdf(&path, &next) => { back += 1; false }
                    Some(_) => true,
                    None => false,
                }
            });
            if back > 0 { said.push(format!("Steam's overlay back as it was ({back} account(s))")); }
        }
    }
    said
}

/// Whether the overlay is where Core wants it in every account (None: no Steam or no account).
fn overlay_settled(root: &Path, target: Option<&str>) -> Option<bool> {
    let files = local_configs(root);
    if files.is_empty() { return None; }
    let owed = load_owed();
    Some(match target {
        Some(value) => files.iter().all(|file| std::fs::read_to_string(file).ok().and_then(|text| system_value(&text, OVERLAY)).as_deref().map(str::trim) == Some(value)),
        None => owed.overlay.is_empty(),
    })
}

/// Everything Core changes in Steam's files, done now. Steam must be closed (the caller checked).
fn apply_closed(why: &str) {
    let _guard = BUSY.lock().unwrap_or_else(|e| e.into_inner());
    let Some(root) = steam_root() else { return };
    if crate::eternal::steam_tools::steam_running() { return; }
    let active = crate::gaming_mode::active();
    let mut owed = load_owed();
    let before = owed.clone();
    let said = overlay_step(&mut owed, &root, overlay_target(active, overlay_wanted()));
    if owed != before { save_owed(&owed); }
    for line in said { crate::log::info(&format!("{LOG} {line} ({why})")); }
    // The Home chords and the quiet Desktop layout, by their own rules (both write only while Steam is closed).
    let _ = crate::eternal::home_keys::check();
}

// ——— What's still owed, and the moment ———————————————————————————————————————————————————————————————

/// Pure: the switches still waiting for Steam to close, in the words the log and the page use.
pub fn pending(layout_waits: bool, chords_wait: bool, overlay_settled: Option<bool>) -> Vec<&'static str> {
    let mut out = Vec::new();
    if layout_waits { out.push("Desktop layout"); }
    if chords_wait { out.push("Home chords"); }
    if overlay_settled == Some(false) { out.push("overlay"); }
    out
}

fn owed_now() -> Vec<&'static str> {
    let Some(root) = steam_root() else { return Vec::new() };
    if !crate::gaming_mode::active() { return Vec::new(); }
    let desktop = crate::eternal::steam_desktop::status();
    let keys = crate::eternal::home_keys::status();
    pending(desktop.waiting_for_steam, keys.waiting_for_steam, overlay_settled(&root, overlay_target(true, overlay_wanted())))
}

/// Pure: whether a quiet restart may go now.
pub fn may_restart(owed: usize, allowed: bool, tried: bool, game: bool, downloading: bool) -> Result<(), &'static str> {
    if owed == 0 { return Err("nothing owed"); }
    if tried { return Err("already tried once this run"); }
    if !allowed { return Err("waiting for your yes once (Restart Steam quietly)"); }
    if game { return Err("a game is running or suspended"); }
    if downloading { return Err("Steam is downloading"); }
    Ok(())
}

/// A download under way, or Core drives one. Core 3.4.0 (code check N0230): every Steam library is looked at, not only
/// Steam's own; a game record says so (Steam's update running, or started and its record written in the last two
/// minutes, not paused), or a file in a download folder was written in the last two minutes (a folder's own time doesn't
/// change while files inside it are written).
fn downloading(root: &Path) -> bool {
    if crate::eternal::steam_silent::driving_install() { return true; }
    let recent = |path: &Path| std::fs::metadata(path).and_then(|m| m.modified()).ok()
        .and_then(|at| SystemTime::now().duration_since(at).ok()).is_some_and(|age| age < Duration::from_secs(120));
    crate::eternal::steam_remote::libraries(root).iter().any(|apps| {
        let records = std::fs::read_dir(apps).into_iter().flatten().flatten().any(|entry| {
            let path = entry.path();
            let name = entry.file_name().to_string_lossy().to_ascii_lowercase();
            if !(name.starts_with("appmanifest_") && name.ends_with(".acf")) { return false; }
            let Some(flags) = std::fs::read_to_string(&path).ok().and_then(|text| state_flags(&text)) else { return false };
            update_running(flags, recent(&path))
        });
        records || std::fs::read_dir(apps.join("downloading")).into_iter().flatten().flatten().any(|entry| {
            let path = entry.path();
            recent(&path) || (path.is_dir() && std::fs::read_dir(&path).into_iter().flatten().flatten().take(200).any(|inner| recent(&inner.path())))
        })
    })
}

/// A game record's StateFlags.
fn state_flags(text: &str) -> Option<u32> {
    text.lines().find_map(|line| {
        let parts: Vec<&str> = line.split('"').filter(|part| !part.trim().is_empty()).collect();
        (parts.len() == 2 && parts[0].eq_ignore_ascii_case("StateFlags")).then(|| parts[1].trim().parse().ok()).flatten()
    })
}

/// Steam's update running (256), or started (1024) and not paused (512) with its record written lately.
fn update_running(flags: u32, written_lately: bool) -> bool {
    flags & 256 != 0 || (flags & 1024 != 0 && flags & 512 == 0 && written_lately)
}

fn game_in_the_way(app: &AppHandle) -> Option<String> {
    #[cfg(windows)]
    { crate::eternal::steam_remote::games_in_the_way(app) }
    #[cfg(not(windows))]
    { let _ = app; None }
}

fn note(text: String) {
    crate::log::info(&format!("{LOG} {text}"));
    if let Ok(mut last) = LAST.lock() { *last = Some(text); }
}

/// One look (every 30 s): Steam closed → write now; Steam running with something owed → a quiet restart when allowed.
fn tick(app: &AppHandle) {
    if steam_root().is_none() { return; }
    if !crate::eternal::steam_tools::steam_running() {
        let owed = owed_now();
        apply_closed("Steam was closed");
        if !owed.is_empty() { note(format!("set while Steam was closed: {}", owed.join(", "))); }
        return;
    }
    let owed = owed_now();
    if owed.is_empty() { return; }
    let root = steam_root().unwrap_or_default();
    // Core 3.3.0: and for two minutes after a game closed (aster_guards.rs `steam_must_stay`); the next look tries again.
    let game = game_in_the_way(app).is_some() || crate::eternal::aster_guards::steam_must_stay().is_some();
    match may_restart(owed.len(), restart_allowed(), TRIED.load(Ordering::Relaxed), game, downloading(&root)) {
        Ok(()) => { quiet_restart(app, "nothing running", &owed); }
        Err(why) => {
            if !restart_allowed() && !ASKED.swap(true, Ordering::Relaxed) {
                note(format!("waiting for one quiet restart ({}): {why}", owed.join(", ")));
                let _ = app.emit_to("main", "core-steam-quiet", json!({ "kind": "ask", "owed": owed }));
            }
        }
    }
}

/// Steam closed the way it closes itself, everything written, Steam started again in the background. Then the check.
fn quiet_restart(app: &AppHandle, why: &str, owed: &[&str]) -> bool {
    TRIED.store(true, Ordering::Relaxed);
    note(format!("restarting Steam quietly ({why}) for: {}", owed.join(", ")));
    let result = crate::eternal::steam_tools::restart(|| apply_closed("quiet restart"));
    let left = owed_now();
    let ok = result.is_ok() && left.is_empty();
    match &result {
        Err(error) => note(format!("quiet restart didn't happen: {error}")),
        Ok(()) if left.is_empty() => note(format!("quiet restart done: {} in place", owed.join(", "))),
        Ok(()) => note(format!("quiet restart done, but still owed: {}", left.join(", "))),
    }
    let _ = app.emit_to("main", "core-steam-quiet", json!({ "kind": "restarted", "ok": ok, "left": left }));
    ok
}

/// Started once from the plugin's setup: a look 20 s after start, then every 30 s.
pub fn start(app: &AppHandle) {
    if APP.set(app.clone()).is_err() { return; }
    let app = app.clone();
    std::thread::Builder::new().name("Core quiet Steam".into()).spawn(move || {
        std::thread::sleep(Duration::from_secs(20));
        loop {
            tick(&app);
            std::thread::sleep(Duration::from_secs(30));
        }
    }).ok();
}

/// Core is being removed (home_keys.rs's restore_for_uninstall, Steam closed by then): the overlay goes back.
pub fn put_back() -> Vec<String> {
    let _guard = BUSY.lock().unwrap_or_else(|e| e.into_inner());
    let Some(root) = steam_root() else { return Vec::new() };
    if crate::eternal::steam_tools::steam_running() { return vec![format!("{LOG} Steam is still running, so its overlay waits")]; }
    let mut owed = load_owed();
    let before = owed.clone();
    let said = overlay_step(&mut owed, &root, None);
    if owed != before { save_owed(&owed); }
    said.into_iter().map(|line| format!("{LOG} {line}")).collect()
}

/// Core owes the overlay back.
pub fn owes() -> bool { !load_owed().overlay.is_empty() }

// ——— The page and the self-check ——————————————————————————————————————————————————————————————————————

#[derive(Serialize, Clone, Debug, Default)]
#[serde(rename_all = "camelCase")]
pub struct Status {
    pub steam_installed: bool,
    pub steam_running: bool,
    pub active: bool,
    /// The switches still waiting for Steam to close.
    pub owed: Vec<String>,
    /// His yes once to quiet restarts.
    pub allowed: bool,
    /// Steam's overlay is off in every account now (None: no account).
    pub overlay_off: Option<bool>,
    pub overlay_wanted: bool,
    /// What stops a quiet restart now (None: nothing).
    pub blocked: Option<String>,
    pub last: Option<String>,
    pub popups_hidden: u32,
}

pub fn status(app: &AppHandle) -> Status {
    let root = steam_root();
    let owed: Vec<String> = owed_now().into_iter().map(str::to_owned).collect();
    let running = crate::eternal::steam_tools::steam_running();
    let game = game_in_the_way(app);
    let blocked = if !running { None } else { game.map(|name| format!("{name} is running or suspended"))
        .or_else(|| root.as_deref().filter(|root| downloading(root)).map(|_| "Steam is downloading".to_owned())) };
    let overlay_off = root.as_deref().and_then(|root| {
        let files = local_configs(root);
        (!files.is_empty()).then(|| files.iter().all(|file| !overlay_on(std::fs::read_to_string(file).ok().and_then(|text| system_value(&text, OVERLAY)).as_deref())))
    });
    Status {
        steam_installed: root.is_some(), steam_running: running, active: crate::gaming_mode::active(), owed, allowed: restart_allowed(),
        overlay_off, overlay_wanted: overlay_wanted(), blocked, last: LAST.lock().ok().and_then(|last| last.clone()),
        popups_hidden: crate::eternal::steam_silent::popups_hidden(),
    }
}

/// Pure: the self-check's lines from what's true now. `ok` None: nothing to prove here.
pub fn check_lines(desktop: &crate::eternal::steam_desktop::Status, chords_off: Option<bool>, overlay_off: Option<bool>, overlay_wanted: bool,
    popups: u32, owed: &[String], last: Option<&str>) -> Vec<Value> {
    let line = |label: &str, ok: Option<bool>, detail: String| json!({ "label": label, "ok": ok, "detail": detail });
    let bound: Vec<String> = desktop.bound.iter().map(|b| format!("{} {}", b.button, b.action)).collect();
    let layout = if !desktop.steam_installed { line("Desktop layout", None, "Steam isn't installed".into()) }
        else if desktop.source == "none" { line("Desktop layout", Some(false), "No Desktop layout file found where Core looks (see [core:steam-desktop] in the log)".into()) }
        else if bound.is_empty() { line("Desktop layout", Some(true), format!("No face button opens anything in Steam ({} layout{})",
            if desktop.source == "his" { "your" } else { "Steam's default" }, if desktop.quiet { ", Core's quiet layout in place" } else { "" })) }
        else { line("Desktop layout", Some(false), format!("Still bound: {} ({} layout)", bound.join(", "), if desktop.source == "his" { "your" } else { "Steam's default" })) };
    let chords = match chords_off {
        Some(true) => line("Home chords", Some(true), "Steam's Home chords and \"Guide button focuses Steam\" are off".into()),
        Some(false) => line("Home chords", Some(false), "Steam's Home chords are still on".into()),
        None => line("Home chords", None, "No Steam account to read".into()),
    };
    let overlay = match (overlay_wanted, overlay_off) {
        (_, None) => line("Overlay", None, "No Steam account to read".into()),
        (false, Some(true)) => line("Overlay", Some(true), "Off, as set (Settings › Steam brings it back)".into()),
        (false, Some(false)) => line("Overlay", Some(false), "Still on: Core turns it off at the next quiet moment".into()),
        (true, Some(off)) => line("Overlay", Some(true), format!("On, by your switch{}", if off { " (Core gives it back at the next quiet moment)" } else { "" })),
    };
    let notifications = match (overlay_wanted, overlay_off) {
        (false, Some(true)) => line("In-game notifications", Some(true), "None: Steam's overlay draws them, and it's off".into()),
        (true, _) => line("In-game notifications", None, "The overlay is on by your switch, so Steam's own Notifications setting decides".into()),
        _ => line("In-game notifications", Some(false), "Wait for the overlay to go off".into()),
    };
    let popups = line("Steam pop-ups hidden", None, if popups == 0 { "None showed this run".into() } else { format!("{popups} this run (notification toasts and offers; launch questions, keys and agreements left alone)") });
    let moment = line("Last quiet moment", if owed.is_empty() { Some(true) } else { Some(false) },
        match (owed.is_empty(), last) {
            (true, Some(last)) => format!("Nothing owed. {last}"),
            (true, None) => "Nothing owed".into(),
            (false, Some(last)) => format!("Still owed: {}. {last}", owed.join(", ")),
            (false, None) => format!("Still owed: {}", owed.join(", ")),
        });
    vec![layout, chords, overlay, notifications, popups, moment]
}

/// The tour report's "Steam is quiet" self-check.
pub async fn self_check(app: AppHandle) -> Value {
    tauri::async_runtime::spawn_blocking(move || {
        let desktop = crate::eternal::steam_desktop::status();
        let keys = crate::eternal::home_keys::status();
        let now = status(&app);
        let lines = check_lines(&desktop, keys.steam_chords_off, now.overlay_off, now.overlay_wanted, now.popups_hidden, &now.owed, now.last.as_deref());
        json!({ "lines": lines, "search": crate::eternal::steam_desktop::search_lines() })
    }).await.unwrap_or(Value::Null)
}

#[tauri::command]
pub async fn steam_quiet_status(app: AppHandle) -> Status {
    tauri::async_runtime::spawn_blocking(move || status(&app)).await.unwrap_or_default()
}

/// His press ("Restart Steam quietly"): his yes once. A quiet restart now, unless a game or a download is in the way.
#[tauri::command]
pub async fn steam_quiet_restart(app: AppHandle) -> Result<Status, String> {
    tauri::async_runtime::spawn_blocking(move || {
        if let Some(game) = game_in_the_way(&app) { return Err(format!("{game} is running or suspended. Steam restarts only with nothing in the way")); }
        if let Some(why) = crate::eternal::aster_guards::steam_must_stay() { return Err(why.into()); } // Core 3.3.0
        // Never in the middle of a download either (the press says "unless a game or a download is in the way").
        let running = crate::eternal::steam_tools::steam_running();
        if running && steam_root().as_deref().is_some_and(downloading) {
            crate::log::info(&format!("{LOG} restart now (his press) held: Steam is downloading"));
            return Err("Steam is downloading. Steam restarts once the download is done".into());
        }
        let owed = owed_now();
        crate::log::info(&format!("{LOG} restart now (his press) for: {}", if owed.is_empty() { "a check".to_owned() } else { owed.join(", ") }));
        if running { quiet_restart(&app, "his press", &owed); } else { apply_closed("his press, Steam was closed"); }
        Ok(status(&app))
    }).await.map_err(|e| e.to_string())?
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn a_game_record_tells_a_running_download() {
        assert_eq!(state_flags("\"AppState\"\n{\n\t\"appid\"\t\t\"440\"\n\t\"StateFlags\"\t\t\"1026\"\n}\n"), Some(1026));
        assert_eq!(state_flags("\"AppState\"\n{\n}\n"), None);
        assert!(update_running(4 | 256, false));
        assert!(update_running(1026, true));
        assert!(!update_running(1026, false));
        assert!(!update_running(1024 | 512 | 2, true));
        assert!(!update_running(6, true));
        assert!(!update_running(4, true));
    }

    const LOCAL: &str = "\"UserLocalConfigStore\"\n{\n\t\"Software\"\n\t{\n\t\t\"Valve\"\n\t\t{\n\t\t}\n\t}\n\t\"system\"\n\t{\n\t\t\"EnableGameOverlay\"\t\t\"1\"\n\t\t\"InGameOverlayShortcutKey\"\t\t\"Shift\tKEY_TAB\"\n\t}\n}\n";

    #[test]
    fn the_overlay_switch_is_read_and_set_under_system_only() {
        assert_eq!(system_value(LOCAL, OVERLAY).as_deref(), Some("1"));
        let off = system_set(LOCAL, OVERLAY, Some("0")).unwrap();
        assert_eq!(system_value(&off, OVERLAY).as_deref(), Some("0"));
        assert_eq!(off.lines().count(), LOCAL.lines().count());
        assert!(off.contains("InGameOverlayShortcutKey"));
        let gone = system_set(&off, OVERLAY, None).unwrap();
        assert_eq!(system_value(&gone, OVERLAY), None);
        // A key of the same name deeper down is never touched.
        let deeper = LOCAL.replace("\t\t\"EnableGameOverlay\"\t\t\"1\"\n", "").replace("\t\t\"Valve\"\n\t\t{\n", "\t\t\"Valve\"\n\t\t{\n\t\t\t\"EnableGameOverlay\"\t\t\"1\"\n");
        assert_eq!(system_value(&deeper, OVERLAY), None);
        let set = system_set(&deeper, OVERLAY, Some("0")).unwrap();
        assert_eq!(system_value(&set, OVERLAY).as_deref(), Some("0"));
        assert!(set.contains("\t\t\t\"EnableGameOverlay\"\t\t\"1\""), "the deeper one stays");
    }

    #[test]
    fn a_file_without_system_gets_the_block_and_windows_endings_stay() {
        let bare = "\"UserLocalConfigStore\"\r\n{\r\n\t\"Software\"\r\n\t{\r\n\t}\r\n}\r\n";
        let set = system_set(bare, OVERLAY, Some("0")).unwrap();
        assert_eq!(system_value(&set, OVERLAY).as_deref(), Some("0"));
        assert!(!set.replace("\r\n", "").contains('\n'));
        assert!(system_set("\"Other\"\n{\n}\n", OVERLAY, Some("0")).is_none());
        assert!(overlay_on(None) && overlay_on(Some("1")) && !overlay_on(Some("0")));
    }

    #[test]
    fn the_overlay_is_off_only_in_gaming_mode_and_only_without_his_switch() {
        assert_eq!(overlay_target(true, false), Some("0"));
        assert_eq!(overlay_target(true, true), None);
        assert_eq!(overlay_target(false, false), None);
    }

    #[test]
    fn a_quiet_restart_needs_his_yes_and_nothing_running() {
        assert_eq!(may_restart(0, true, false, false, false), Err("nothing owed"));
        assert!(may_restart(2, false, false, false, false).is_err());
        assert_eq!(may_restart(2, true, false, true, false), Err("a game is running or suspended"));
        assert_eq!(may_restart(2, true, false, false, true), Err("Steam is downloading"));
        assert_eq!(may_restart(2, true, true, false, false), Err("already tried once this run"));
        assert_eq!(may_restart(2, true, false, false, false), Ok(()));
        assert_eq!(pending(true, false, Some(false)), vec!["Desktop layout", "overlay"]);
        assert!(pending(false, false, None).is_empty());
    }

    #[test]
    fn the_self_check_proves_each_switch() {
        let mut desktop = crate::eternal::steam_desktop::Status { steam_installed: true, source: "steam".into(), quiet: true, ..Default::default() };
        let lines = check_lines(&desktop, Some(true), Some(true), false, 2, &[], Some("quiet restart done"));
        let oks: Vec<Option<bool>> = lines.iter().map(|line| line["ok"].as_bool()).collect();
        assert_eq!(oks, vec![Some(true), Some(true), Some(true), Some(true), None, Some(true)]);
        assert!(lines[0]["detail"].as_str().unwrap().contains("Core's quiet layout in place"));
        desktop.bound = vec![crate::eternal::steam_desktop::Bound { button: "X".into(), action: "SHOW_KEYBOARD".into() }];
        desktop.quiet = false;
        let lines = check_lines(&desktop, Some(false), Some(false), false, 0, &["Desktop layout".to_owned()], None);
        assert_eq!(lines[0]["ok"], json!(false));
        assert!(lines[0]["detail"].as_str().unwrap().contains("X SHOW_KEYBOARD"));
        assert_eq!(lines[5]["ok"], json!(false));
    }
}
