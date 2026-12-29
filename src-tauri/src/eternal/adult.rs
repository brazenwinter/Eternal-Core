//! Core 3.5.0 (tour item 2, drawing 61 T34Adult; Vonn's rules of 28 Dec 2026): adult games.
//!
//! What counts as adult (his words: "auto recognized to the best of cores abilities"), in this order:
//! 1. his own mark (yes or no) from the game's Options, which always wins (kept in settings, applied by the page:
//!    src/eternal/adult/adultRules.ts);
//! 2. a sure source: Steam's content descriptor 3 (Adult Only Sexual Content), or 4 (Frequent Nudity or Sexual Content)
//!    together with an adult tag (Hentai or NSFW); RomM's IGDB theme "Erotic" or an ESRB "AO"; LaunchBox's ESRB
//!    "AO - Adults Only". A game from another store inherits its Steam app's answer only on an exact title match.
//! 3. unsure: descriptor 4 alone with Sexual Content among its five top tags. Treated as adult and listed under Which
//!    games until he answers.
//! Never from violence or maturity alone (ESRB M, PEGI 18, descriptors 1, 2 and 5 are never read as adult).
//!
//! Steam's tag ids are looked up by name in Steam's own tag list (tagdata/populartags) at run time, never written here.
//! The log says counts only, never a game's name. The page sends back the final list (marks applied), which Rust uses to
//! keep ids and names out of its own log lines (`hide_adult`).
//!
//! Keep from friends (one switch, on at first): Steam makes the game private (IAccountPrivateAppsService through Core's own
//! Steam web pass, eternal/steam_remote.rs); Discord's desktop app is closed while the game runs and opened again hidden
//! after (never in a call without asking, never its status, settings or files); Xbox shows him offline (Cloaked) while an
//! Xbox game runs and is put back after, also at Core's next start after a crash. None of it reads or logs a token.

use std::collections::HashSet;
use std::sync::{LazyLock, Mutex};

use serde::{Deserialize, Serialize};
use serde_json::{json, Value};
use tauri::{AppHandle, Manager};

const LOG: &str = "[core:adult]";
/// The neutral word Core's log uses for an adult game.
pub(crate) const NEUTRAL: &str = "an adult game";

fn log(line: &str) { crate::log::info(&format!("{LOG} {line}")); }

// ---- Steam: what the store item says ---------------------------------------------------------------------------------

/// From one GetItems store item: its content descriptors and its tags, the most used first, and its title.
#[derive(Debug, Clone, Default, Serialize, Deserialize, PartialEq)]
#[serde(rename_all = "camelCase", default)]
pub struct SteamSigns {
    /// False on facts saved before 3.5.0, so they're asked again once.
    pub read: bool,
    pub descriptors: Vec<u32>,
    pub tags: Vec<u32>,
    pub title: String,
}

fn ids_in(value: Option<&Value>) -> Vec<u32> {
    value.and_then(Value::as_array).into_iter().flatten()
        .filter_map(|id| id.as_u64().or_else(|| id.as_str().and_then(|text| text.trim().parse().ok())))
        .filter_map(|id| u32::try_from(id).ok()).collect()
}

/// Steam names the descriptor list `content_descriptorids` in the store item; an older shape kept them under
/// `content_descriptors.ids`. Both are read, so a renamed field doesn't quietly mark nothing.
pub(crate) fn steam_signs(item: &Value) -> SteamSigns {
    let mut descriptors = ids_in(item.get("content_descriptorids"));
    if descriptors.is_empty() { descriptors = ids_in(item.pointer("/content_descriptors/ids")); }
    if descriptors.is_empty() { descriptors = ids_in(item.get("content_descriptors")); }
    // Weighted tags when Steam gives them (include_tag_count), else `tagids` in Steam's own order (most used first).
    let mut weighted: Vec<(u64, u32)> = item.get("tags").and_then(Value::as_array).into_iter().flatten()
        .filter_map(|tag| Some((tag.get("weight").and_then(Value::as_u64).unwrap_or(0), u32::try_from(tag.get("tagid")?.as_u64()?).ok()?)))
        .collect();
    weighted.sort_by(|a, b| b.0.cmp(&a.0));
    let tags = if weighted.is_empty() { ids_in(item.get("tagids")) } else { weighted.into_iter().map(|(_, id)| id).collect() };
    let title = item.get("name").and_then(Value::as_str).unwrap_or_default().trim().to_owned();
    SteamSigns { read: true, descriptors, tags, title }
}

/// Steam's own ids for the three tags the rules read, found by their English names.
#[derive(Debug, Clone, Copy, Default, PartialEq)]
pub(crate) struct AdultTags { pub hentai: Option<u32>, pub nsfw: Option<u32>, pub sexual: Option<u32> }

pub(crate) fn adult_tags_of(list: &Value) -> AdultTags {
    let find = |name: &str| list.as_array().into_iter().flatten().find_map(|tag| {
        (tag.get("name")?.as_str()?.trim().eq_ignore_ascii_case(name)).then(|| u32::try_from(tag.get("tagid")?.as_u64()?).ok()).flatten()
    });
    AdultTags { hentai: find("Hentai"), nsfw: find("NSFW"), sexual: find("Sexual Content") }
}

static TAGS: LazyLock<Mutex<Option<AdultTags>>> = LazyLock::new(|| Mutex::new(None));

async fn adult_tags() -> AdultTags {
    if let Some(known) = TAGS.lock().ok().and_then(|tags| *tags) { return known; }
    let found = crate::art::get_json(crate::art::client().get("https://store.steampowered.com/tagdata/populartags/english")).await
        .map(|list| adult_tags_of(&list));
    match found {
        Some(tags) if tags.sexual.is_some() || tags.hentai.is_some() || tags.nsfw.is_some() => {
            if let Ok(mut kept) = TAGS.lock() { *kept = Some(tags); }
            tags
        }
        _ => { log("Steam's tag list couldn't be read; only the adult-only rating marks a game this time"); AdultTags::default() }
    }
}

#[derive(Debug, Clone, Copy, PartialEq, Eq, Serialize)]
#[serde(rename_all = "camelCase")]
pub enum Found { Sure, Unsure }

/// Drawing 61's Steam rule. Descriptors 1, 2 and 5 (violence, gore, mature) are never read.
pub(crate) fn steam_verdict(signs: &SteamSigns, tags: AdultTags) -> Option<Found> {
    if signs.descriptors.contains(&3) { return Some(Found::Sure); }
    if !signs.descriptors.contains(&4) { return None; }
    let has = |tag: Option<u32>, within: usize| tag.is_some_and(|tag| signs.tags.iter().take(within).any(|id| *id == tag));
    if has(tags.hentai, usize::MAX) || has(tags.nsfw, usize::MAX) { return Some(Found::Sure); }
    if has(tags.sexual, 5) { return Some(Found::Unsure); }
    None
}

/// A Steam store item (the Store's rows and deals): adult by the same rule, with the tag ids Core already looked up (until
/// then the adult-only rating alone counts). Unsure counts too: the rows only leave it out, search still finds it.
pub(crate) fn store_item_adult(item: &Value) -> bool {
    let tags = TAGS.lock().ok().and_then(|tags| *tags).unwrap_or_default();
    steam_verdict(&steam_signs(item), tags).is_some()
}

// ---- RomM and LaunchBox ----------------------------------------------------------------------------------------------

fn is_ao(text: &str) -> bool {
    let text = text.trim();
    let upper = text.to_ascii_uppercase();
    upper == "AO" || upper.starts_with("AO ") || upper.starts_with("AO-") || upper.contains("ADULTS ONLY")
        || upper.ends_with(":AO") || upper.ends_with(" AO") || upper == "ESRB_AO"
}

/// A rating entry of RomM's: a plain word ("AO", "ESRB:AO") or an object with `rating` and maybe `category`.
fn rating_is_ao(entry: &Value) -> bool {
    if let Some(text) = entry.as_str() { return is_ao(text); }
    let rating = entry.get("rating").or_else(|| entry.get("name")).and_then(|value| value.as_str().map(str::to_owned).or_else(|| value.as_u64().map(|n| n.to_string())));
    let category = entry.get("category").and_then(|value| value.as_str().map(str::to_owned)).unwrap_or_default();
    rating.is_some_and(|rating| is_ao(&rating) && (category.is_empty() || category.to_ascii_uppercase().contains("ESRB")))
}

/// RomM's answer for one ROM: IGDB's theme "Erotic", or an ESRB "AO" in igdb_metadata, ss_metadata or metadatum.
pub(crate) fn romm_adult(rom: &Value) -> bool {
    let theme = rom.pointer("/igdb_metadata/themes").and_then(Value::as_array).into_iter().flatten().any(|theme| {
        theme.as_str().or_else(|| theme.get("name").and_then(Value::as_str)).is_some_and(|name| name.trim().eq_ignore_ascii_case("erotic"))
    });
    theme || ["igdb_metadata", "ss_metadata", "metadatum"].iter().any(|place| {
        rom.get(*place).and_then(|meta| meta.get("age_ratings")).and_then(Value::as_array).into_iter().flatten().any(rating_is_ao)
    })
}

/// LaunchBox's ESRB field as the metadata page keeps it (metadata_sources.rs "esrb").
pub(crate) fn launchbox_adult(esrb: &str) -> bool { esrb.trim().to_ascii_uppercase().starts_with("AO") }

// ---- The library's answer --------------------------------------------------------------------------------------------

#[derive(Debug, Clone, Serialize, PartialEq)]
#[serde(rename_all = "camelCase")]
pub struct FoundRow { pub id: String, pub found: Found, pub from: &'static str }

fn plain_title(title: &str) -> String {
    title.chars().filter(|ch| ch.is_alphanumeric() || ch.is_whitespace()).collect::<String>()
        .split_whitespace().collect::<Vec<_>>().join(" ").to_lowercase()
}

/// Whether two titles are the same game's title (case, marks like ™ and punctuation aside).
pub(crate) fn same_title(a: &str, b: &str) -> bool { let a = plain_title(a); !a.is_empty() && a == plain_title(b) }

fn library_found(app: &AppHandle, tags: AdultTags) -> Vec<FoundRow> {
    let Some(state) = app.try_state::<crate::store::AppState>() else { return Vec::new() };
    let Ok(cache) = state.cache.lock() else { return Vec::new() };
    let mut rows = Vec::new();
    for game in &cache.library {
        if game.kind.as_deref() == Some("app") { continue; }
        // A Steam game reads its own app; a game from another store reads the Steam app Core matched it with (by name), and
        // only when the two titles are the same.
        let appid = game.steam_app_id.or_else(|| cache.art.get(&game.id).and_then(|art| art.steam_app_id));
        let mut found = None;
        if let Some(appid) = appid {
            if let Some(facts) = cache.steam_facts.apps.get(&appid) {
                let signs = &facts.adult;
                if game.source == "steam" || same_title(&game.name, &signs.title) {
                    found = steam_verdict(signs, tags).map(|verdict| (verdict, "steam"));
                }
            }
        }
        if found.is_none() {
            let esrb = cache.local_meta.get(&game.id).and_then(|entry| entry.page.get("esrb")).and_then(Value::as_str).unwrap_or_default();
            if launchbox_adult(esrb) { found = Some((Found::Sure, "launchbox")); }
        }
        if let Some((found, from)) = found { rows.push(FoundRow { id: game.id.clone(), found, from }); }
    }
    rows
}

/// Counts only, never names: "found 4 (3 sure, 1 unsure; steam 3, launchbox 1)".
pub(crate) fn count_line(rows: &[FoundRow]) -> String {
    let sure = rows.iter().filter(|row| row.found == Found::Sure).count();
    let from = |source: &str| rows.iter().filter(|row| row.from == source).count();
    format!("found {} ({sure} sure, {} unsure; steam {}, launchbox {})", rows.len(), rows.len() - sure, from("steam"), from("launchbox"))
}

/// The page asks after each library read: what the sure and unsure sources say about the library's games (RomM's server
/// games are judged on the page from `romm_games`, which carries RomM's own answer).
///
/// `quick` (Core 3.5.0 review): at Core's start the page asks once without waiting for Steam's tag list (up to 12 s, or
/// every time while Steam can't be reached), so Home, the dock and Home Assistant leave adult games out from the first
/// second: the adult-only rating and his marks count at once, the tag rules once the list is in.
#[tauri::command]
pub async fn adult_found(app: AppHandle, quick: Option<bool>) -> Vec<FoundRow> {
    let tags = if quick.unwrap_or(false) { TAGS.lock().ok().and_then(|tags| *tags).unwrap_or_default() } else { adult_tags().await };
    let rows = tauri::async_runtime::spawn_blocking(move || library_found(&app, tags)).await.unwrap_or_default();
    static LAST: Mutex<String> = Mutex::new(String::new());
    let line = count_line(&rows);
    if LAST.lock().map(|mut last| { let changed = *last != line; *last = line.clone(); changed }).unwrap_or(true) { log(&line); }
    rows
}

// ---- The final list, for Rust's own log lines --------------------------------------------------------------------------

static ADULT_IDS: LazyLock<Mutex<HashSet<String>>> = LazyLock::new(|| Mutex::new(HashSet::new()));
/// What the log never writes: the adult games' ids and names, longest first (log.rs asks `hide_adult` for every line).
static HIDDEN: std::sync::RwLock<Vec<String>> = std::sync::RwLock::new(Vec::new());

/// The page's final list (his marks applied, unsure ones included), with the games' names so no log line carries them.
/// Counts only in the log.
#[tauri::command]
pub fn adult_ids_set(ids: Vec<String>, names: Option<Vec<String>>) {
    let count = ids.len();
    let changed = match ADULT_IDS.lock() {
        Ok(mut set) => {
            let changed = set.len() != count || ids.iter().any(|id| !set.contains(id));
            let mut hidden: Vec<String> = ids.iter().cloned().chain(names.unwrap_or_default().into_iter()
                .map(|name| name.trim().to_owned()).filter(|name| name.chars().count() >= 4)).collect();
            hidden.sort_by(|a, b| b.len().cmp(&a.len()).then_with(|| a.cmp(b)));
            hidden.dedup();
            if let Ok(mut terms) = HIDDEN.write() { *terms = hidden; }
            *set = ids.into_iter().collect();
            changed
        }
        Err(_) => false,
    };
    if changed { log(&format!("{count} adult games in the library")); }
}

fn word_char(ch: Option<char>) -> bool { ch.is_some_and(|ch| ch.is_alphanumeric() || ch == '_') }

/// Every log line passes here (log.rs): an adult game's id or name becomes the neutral word, wherever it stands.
pub(crate) fn hide_adult(text: std::borrow::Cow<'_, str>) -> std::borrow::Cow<'_, str> {
    let Ok(terms) = HIDDEN.read() else { return text };
    if terms.is_empty() || !terms.iter().any(|term| text.contains(term.as_str())) { return text; }
    let mut out = text.into_owned();
    for term in terms.iter() {
        let mut from = 0;
        while let Some(found) = out[from..].find(term.as_str()) {
            let at = from + found;
            let end = at + term.len();
            let before = out[..at].chars().next_back();
            let after = out[end..].chars().next();
            if word_char(before) || word_char(after) {
                from = end;
                continue;
            }
            out.replace_range(at..end, NEUTRAL);
            from = at + NEUTRAL.len();
        }
    }
    std::borrow::Cow::Owned(out)
}

// ---- Keep from friends: Steam ------------------------------------------------------------------------------------------

#[derive(Debug, Default, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct SteamPrivacy {
    /// Made private by Core now.
    pub made: Vec<u32>,
    /// Made visible again by Core now (only ones Core itself made private).
    pub undone: Vec<u32>,
    /// Already private before Core asked: his own, never undone and never recorded as Core's.
    pub his: Vec<u32>,
    pub error: Option<String>,
}

fn private_list(body: &str) -> Option<HashSet<u32>> {
    let value: Value = serde_json::from_str(body).ok()?;
    let response = value.get("response")?;
    let list = response.pointer("/private_apps/appids").or_else(|| response.get("appids"))
        .or_else(|| response.get("private_apps").filter(|apps| apps.is_array()));
    Some(list.map(|list| ids_in(Some(list)).into_iter().collect()).unwrap_or_default())
}

/// Makes `make` private and `undo` visible again on Steam. `undo` holds only games Core itself made private (the page
/// keeps that list); one already private before Core asked is his own and is left alone.
#[tauri::command]
pub async fn adult_steam_private(app: AppHandle, make: Vec<u32>, undo: Vec<u32>) -> SteamPrivacy {
    let mut out = SteamPrivacy::default();
    if make.is_empty() && undo.is_empty() { return out; }
    #[cfg(windows)]
    {
        use super::steam_remote::account_service;
        let now = match account_service(&app, "IAccountPrivateAppsService/GetPrivateAppList", "{}".into(), false).await {
            Ok(body) => match private_list(&body) { Some(list) => list, None => { out.error = Some("Steam's answer had no list".into()); HashSet::new() } },
            Err(why) => { out.error = Some(why); HashSet::new() }
        };
        if out.error.is_some() { log(&format!("Steam privacy not read: {}", out.error.as_deref().unwrap_or_default())); return out; }
        let todo: Vec<u32> = make.iter().copied().filter(|id| { let his = now.contains(id); if his { out.his.push(*id); } !his }).collect();
        let back: Vec<u32> = undo.iter().copied().filter(|id| now.contains(id)).collect();
        for (ids, private) in [(todo, true), (back, false)] {
            if ids.is_empty() { continue; }
            let input = json!({ "appids": ids, "private": private }).to_string();
            match account_service(&app, "IAccountPrivateAppsService/ToggleAppPrivacy", input, true).await {
                Ok(_) => if private { out.made.extend(ids) } else { out.undone.extend(ids) },
                Err(why) => { out.error = Some(why); }
            }
        }
        log(&format!("Steam privacy: {} made private, {} made visible again, {} already private by you{}", out.made.len(), out.undone.len(),
            out.his.len(), out.error.as_deref().map(|why| format!(", failed: {why}")).unwrap_or_default()));
    }
    #[cfg(not(windows))]
    { let _ = (&app, make, undo); out.error = Some("Steam isn't on this PC".into()); }
    out
}

// ---- Keep from friends: Discord's desktop app and Xbox presence -------------------------------------------------------

const DISCORD_EXES: [&str; 3] = ["Discord.exe", "DiscordPTB.exe", "DiscordCanary.exe"];

/// What Core put away for a game, kept on disk so a crash puts it back at the next start.
#[derive(Debug, Default, Clone, Serialize, Deserialize, PartialEq)]
#[serde(rename_all = "camelCase", default)]
pub struct Restore {
    /// The Discord program Core closed, to open again hidden.
    pub discord: Option<String>,
    /// Xbox presence was set to Cloaked by Core; put back to Active.
    pub xbox: bool,
}

fn restore_file() -> Option<std::path::PathBuf> {
    std::env::var_os("LOCALAPPDATA").map(|root| std::path::PathBuf::from(root).join("Core").join("adult-restore.json"))
}

fn read_restore() -> Restore {
    restore_file().and_then(|path| std::fs::read(path).ok()).and_then(|bytes| serde_json::from_slice(&bytes).ok()).unwrap_or_default()
}

/// Written through a temp file and a rename; an empty record removes the file (it's Core's own note, not his data).
fn write_restore(restore: &Restore) {
    let Some(path) = restore_file() else { return };
    if *restore == Restore::default() { let _ = std::fs::remove_file(&path); return; }
    if let Some(dir) = path.parent() { let _ = std::fs::create_dir_all(dir); }
    let part = path.with_extension("json.part");
    if serde_json::to_vec(restore).ok().is_some_and(|bytes| std::fs::write(&part, bytes).is_ok()) { let _ = std::fs::rename(&part, &path); }
}

static RESTORE_LOCK: Mutex<()> = Mutex::new(());

fn change_restore(change: impl FnOnce(&mut Restore)) {
    let _held = RESTORE_LOCK.lock();
    let mut restore = read_restore();
    change(&mut restore);
    write_restore(&restore);
}

/// Whether Discord's desktop app holds the microphone right now (a call or a voice channel).
fn discord_in_call() -> bool {
    crate::eternal::mixer::mic_state().apps.iter().any(|app| app.active && app.name.to_ascii_lowercase().starts_with("discord"))
}

fn discord_pids() -> Vec<u32> { DISCORD_EXES.iter().flat_map(|name| super::procs::pids_named(name)).collect() }

#[cfg(windows)]
fn discord_program() -> Option<String> {
    use sysinfo::{Pid, ProcessRefreshKind, ProcessesToUpdate, System};
    let pid = *discord_pids().first()?;
    let mut system = System::new();
    system.refresh_processes_specifics(ProcessesToUpdate::Some(&[Pid::from_u32(pid)]), true, ProcessRefreshKind::nothing().with_exe(sysinfo::UpdateKind::Always));
    system.process(Pid::from_u32(pid))?.exe().map(|path| path.to_string_lossy().into_owned())
}
#[cfg(not(windows))]
fn discord_program() -> Option<String> { None }

#[cfg(windows)]
fn end_discord() -> bool {
    use sysinfo::{Pid, ProcessRefreshKind, ProcessesToUpdate, System};
    let pids: Vec<Pid> = discord_pids().into_iter().map(Pid::from_u32).collect();
    let mut system = System::new();
    system.refresh_processes_specifics(ProcessesToUpdate::Some(&pids), true, ProcessRefreshKind::nothing());
    for pid in &pids { if let Some(process) = system.process(*pid) { process.kill(); } }
    // Wait until every Discord process is gone (up to 10 s).
    for _ in 0..40 {
        if discord_pids().is_empty() { return true; }
        std::thread::sleep(std::time::Duration::from_millis(250));
    }
    discord_pids().is_empty()
}
#[cfg(not(windows))]
fn end_discord() -> bool { false }

/// Opens Discord again, minimized to its tray: through its own Update.exe when it has one (as its Start menu entry does).
#[cfg(windows)]
fn open_discord(program: &str) {
    use std::os::windows::process::CommandExt;
    const NO_WINDOW: u32 = 0x0800_0000;
    let exe = std::path::Path::new(program);
    let name = exe.file_name().map(|name| name.to_string_lossy().into_owned()).unwrap_or_else(|| "Discord.exe".into());
    let update = exe.parent().and_then(|app| app.parent()).map(|root| root.join("Update.exe")).filter(|path| path.is_file());
    let started = match update {
        Some(update) => std::process::Command::new(update).args(["--processStart", name.as_str(), "--process-start-args", "--start-minimized"])
            .creation_flags(NO_WINDOW).spawn().is_ok(),
        None => std::process::Command::new(exe).arg("--start-minimized").creation_flags(NO_WINDOW).spawn().is_ok(),
    };
    log(&format!("Discord's app opened again, hidden: {started}"));
}
#[cfg(not(windows))]
fn open_discord(_program: &str) {}

/// Before an adult game starts. `discord`: close Discord's desktop app (unless `call_ok` is false and it's in a call);
/// `xbox`: appear offline on Xbox. Each answer is one word: "absent", "closed", "call", "failed" for Discord;
/// "cloaked", "already", "signedOut", "failed" for Xbox; "skipped" when not asked.
#[derive(Debug, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct Before { pub discord: &'static str, pub xbox: &'static str, pub why: Option<String> }

#[tauri::command]
pub async fn adult_friends_before(app: AppHandle, discord: bool, xbox: bool, call_ok: bool) -> Before {
    let mut why = None;
    let discord_word = if !discord { "skipped" } else {
        tauri::async_runtime::spawn_blocking(move || {
            if discord_pids().is_empty() { return "absent"; }
            if !call_ok && discord_in_call() { return "call"; }
            let program = discord_program();
            if !end_discord() { return "failed"; }
            if let Some(program) = program { change_restore(|restore| restore.discord = Some(program)); }
            "closed"
        }).await.unwrap_or("failed")
    };
    let xbox_word = if !xbox { "skipped" } else {
        match set_presence(&app, true).await {
            Ok(word) => word,
            Err(error) => { why = Some(error); "failed" }
        }
    };
    log(&format!("before an adult game: Discord {discord_word}, Xbox {xbox_word}"));
    Before { discord: discord_word, xbox: xbox_word, why }
}

/// After the game (or at the next start after a crash): Discord opened again hidden, Xbox back to Active. Only what
/// Core itself put away.
#[tauri::command]
pub async fn adult_friends_after(app: AppHandle) {
    put_back(&app).await;
}

async fn put_back(app: &AppHandle) {
    let restore = { let _held = RESTORE_LOCK.lock(); read_restore() };
    if restore == Restore::default() { return; }
    if let Some(program) = restore.discord.clone() {
        let reopen = discord_pids().is_empty();
        let _ = tauri::async_runtime::spawn_blocking(move || if reopen { open_discord(&program) }).await;
        change_restore(|restore| restore.discord = None);
    }
    if restore.xbox {
        match set_presence(app, false).await {
            Ok(_) => change_restore(|restore| restore.xbox = false),
            Err(why) => log(&format!("Xbox presence not put back yet ({why}); tried again at the next game or start")),
        }
    }
}

/// Whether an adult game (the page's final list) runs now. Core 3.5.0 review: after Core restarts while one still runs, putting
/// Discord and Xbox back at start would show it to friends; the page puts them back once it closes (friends.ts).
fn adult_running(app: &AppHandle) -> bool {
    let Ok(adult) = ADULT_IDS.lock() else { return false };
    if adult.is_empty() { return false; }
    let Some(state) = app.try_state::<crate::store::AppState>() else { return false };
    let Ok(running) = state.running.lock() else { return false };
    running.iter().any(|entry| adult.contains(&entry.id))
}

/// At Core's start: anything a crash left put away comes back (Discord hidden, Xbox Active), unless the adult game it was
/// put away for still runs.
pub fn at_start(app: &AppHandle) {
    let app = app.clone();
    tauri::async_runtime::spawn(async move {
        tokio::time::sleep(std::time::Duration::from_secs(20)).await;
        if read_restore() == Restore::default() { return; }
        if adult_running(&app) { log("an adult game still runs: Discord and Xbox come back once it closes"); return; }
        log("putting back what an earlier run put away for an adult game");
        put_back(&app).await;
    });
}

const PRESENCE: &str = "https://userpresence.xboxlive.com/users/xuid(";

/// Cloaked (appear offline) or back to Active. Not in Microsoft's public docs; the open xbox-webapi library documents
/// it. Before cloaking, Core reads his own state: already offline (his own Appear offline) is left as it is and never
/// "put back".
async fn set_presence(app: &AppHandle, cloak: bool) -> Result<&'static str, String> {
    let (auth, xuid) = crate::accounts::xbox_live_auth(app, false).await.map_err(|why| {
        if why == crate::accounts::XBOX_NOT_SIGNED_IN { "signedOut".to_string() } else { "Xbox sign-in not usable".to_string() }
    })?;
    if !xuid.bytes().all(|byte| byte.is_ascii_digit()) || xuid.is_empty() { return Err("no Xbox account".into()); }
    let http = reqwest::Client::builder().timeout(std::time::Duration::from_secs(10)).user_agent("Core (game launcher)").build().unwrap_or_default();
    if cloak {
        let own = http.get(format!("{PRESENCE}{xuid})")).header("Authorization", auth.as_str()).header("x-xbl-contract-version", "3")
            .header("Accept", "application/json").send().await.ok();
        if let Some(response) = own.filter(|response| response.status().is_success()) {
            let state = response.json::<Value>().await.ok().and_then(|body| body.get("state").and_then(Value::as_str).map(str::to_owned));
            if state.as_deref().is_some_and(|state| state.eq_ignore_ascii_case("offline")) { return Ok("already"); }
        }
    }
    let response = http.put(format!("{PRESENCE}{xuid})/state")).header("Authorization", auth.as_str()).header("x-xbl-contract-version", "3")
        .header("Content-Type", "application/json").body(json!({ "state": if cloak { "Cloaked" } else { "Active" } }).to_string())
        .send().await.map_err(|_| "Xbox Live couldn't be reached".to_string())?;
    let code = response.status().as_u16();
    if !(200..300).contains(&code) { return Err(format!("Xbox Live said HTTP {code}")); }
    if cloak { change_restore(|restore| restore.xbox = true); }
    Ok(if cloak { "cloaked" } else { "active" })
}

#[cfg(test)]
mod tests {
    use super::*;

    const TAGS: AdultTags = AdultTags { hentai: Some(9130), nsfw: Some(24904), sexual: Some(12095) };

    fn signs(descriptors: &[u32], tags: &[u32]) -> SteamSigns {
        SteamSigns { read: true, descriptors: descriptors.to_vec(), tags: tags.to_vec(), title: "Game".into() }
    }

    #[test]
    fn steam_descriptors_follow_the_drawing() {
        assert_eq!(steam_verdict(&signs(&[3], &[]), TAGS), Some(Found::Sure), "adult only sexual content alone is sure");
        assert_eq!(steam_verdict(&signs(&[4], &[1, 24904]), TAGS), Some(Found::Sure), "4 with NSFW is sure");
        assert_eq!(steam_verdict(&signs(&[4], &[9130]), TAGS), Some(Found::Sure), "4 with Hentai is sure");
        assert_eq!(steam_verdict(&signs(&[4], &[1, 2, 12095]), TAGS), Some(Found::Unsure), "4 with Sexual Content in the top 5");
        assert_eq!(steam_verdict(&signs(&[4], &[1, 2, 3, 4, 5, 12095]), TAGS), None, "Sexual Content below the top 5");
        assert_eq!(steam_verdict(&signs(&[4], &[1]), TAGS), None, "4 alone isn't enough");
    }

    #[test]
    fn violence_and_maturity_never_count() {
        assert_eq!(steam_verdict(&signs(&[1, 2, 5], &[12095, 24904]), TAGS), None);
        assert_eq!(steam_verdict(&signs(&[], &[9130]), TAGS), None, "a tag without a descriptor isn't enough");
    }

    #[test]
    fn unknown_tag_ids_leave_only_the_rating() {
        assert_eq!(steam_verdict(&signs(&[4], &[24904]), AdultTags::default()), None);
        assert_eq!(steam_verdict(&signs(&[3], &[]), AdultTags::default()), Some(Found::Sure));
    }

    #[test]
    fn signs_read_from_a_store_item() {
        let item = json!({ "name": " Game™ ", "content_descriptorids": [1, 4],
            "tags": [{ "tagid": 19, "weight": 50 }, { "tagid": 12095, "weight": 900 }], "tagids": [19, 12095] });
        let read = steam_signs(&item);
        assert_eq!(read.descriptors, [1, 4]);
        assert_eq!(read.tags, [12095, 19], "weighted, heaviest first");
        assert_eq!(read.title, "Game™");
        assert_eq!(steam_signs(&json!({ "content_descriptors": { "ids": [3] }, "tagids": [5, 6] })).descriptors, [3]);
        assert_eq!(steam_signs(&json!({ "tagids": [5, 6] })).tags, [5, 6]);
    }

    #[test]
    fn steam_tag_ids_are_found_by_name() {
        let list = json!([{ "tagid": 19, "name": "Action" }, { "tagid": 12095, "name": "Sexual Content" }, { "tagid": 24904, "name": "NSFW" }]);
        assert_eq!(adult_tags_of(&list), AdultTags { hentai: None, nsfw: Some(24904), sexual: Some(12095) });
    }

    #[test]
    fn romm_reads_erotic_and_ao_only() {
        assert!(romm_adult(&json!({ "igdb_metadata": { "themes": ["Action", "Erotic"] } })));
        assert!(romm_adult(&json!({ "igdb_metadata": { "themes": [{ "name": "Erotic" }] } })));
        assert!(romm_adult(&json!({ "igdb_metadata": { "age_ratings": [{ "rating": "AO", "category": "ESRB" }] } })));
        assert!(romm_adult(&json!({ "metadatum": { "age_ratings": ["AO"] } })));
        assert!(!romm_adult(&json!({ "igdb_metadata": { "age_ratings": [{ "rating": "M", "category": "ESRB" }, { "rating": "18", "category": "PEGI" }] } })));
        assert!(!romm_adult(&json!({ "igdb_metadata": { "themes": ["Horror"] } })));
        assert!(!romm_adult(&json!({})));
    }

    #[test]
    fn launchbox_ao_only() {
        assert!(launchbox_adult("AO - Adults Only"));
        assert!(!launchbox_adult("M - Mature"));
        assert!(!launchbox_adult(""));
    }

    #[test]
    fn titles_match_only_when_the_same() {
        assert!(same_title("DOOM Eternal™", "Doom Eternal"));
        assert!(!same_title("Doom", "Doom Eternal"));
        assert!(!same_title("", ""));
    }

    #[test]
    fn the_log_line_has_counts_only() {
        let rows = vec![FoundRow { id: "steam:1".into(), found: Found::Sure, from: "steam" },
            FoundRow { id: "custom:2".into(), found: Found::Unsure, from: "steam" }];
        let line = count_line(&rows);
        assert_eq!(line, "found 2 (1 sure, 1 unsure; steam 2, launchbox 0)");
        assert!(!line.contains("steam:1"));
    }

    #[test]
    fn neutral_names_for_adult_games_in_rust_logs() {
        adult_ids_set(vec!["steam:77".into()], Some(vec!["Glasswing Nights".into(), "Ion".into()]));
        let line = hide_adult("launch steam:77: Glasswing Nights started; steam:770 too; Ion stays".into());
        assert_eq!(line, "launch an adult game: an adult game started; steam:770 too; Ion stays");
        assert!(matches!(hide_adult("nothing here".into()), std::borrow::Cow::Borrowed(_)));
    }

    #[test]
    fn steam_private_list_reads() {
        assert_eq!(private_list(r#"{"response":{"private_apps":{"appids":[10,20]}}}"#), Some([10, 20].into_iter().collect()));
        assert_eq!(private_list(r#"{"response":{}}"#), Some(HashSet::new()));
        assert_eq!(private_list("nope"), None);
    }
}
