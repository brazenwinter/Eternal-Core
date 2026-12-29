//! Core 3.1.0, emulation item 1: saves that follow you. A game's own save (a battery save, a memory card of its own) goes
//! between this PC and his RomM 5.5 server, where Cocoon's Amber on the Thor reads and writes the same saves.
//!
//! - Off until he turns it on (Settings › Emulation › Saves follow you, `eternal.saveSync`). Turning it on first makes a
//!   restore point of every emulator's saves (backup.rs, kind "before-sync", kept for good); nothing syncs without it.
//! - Before a game starts, a newer save comes down (`saves_before_play`); after he quits (`saves_after_play`, on the page's
//!   game-stopped) and when he suspends it (`after_suspend`, from resume.rs) this PC's save goes up.
//! - The rules (never older over newer, both changed asks and keeps the other, nothing goes up before he chooses for that
//!   game) are in rules.rs, tested with a fake RomM. Questions go to the existing Options sheet (src/eternal/saves/).
//! - Every decision is one `[core:saves]` line: the game's title, the direction and why. Never a file's contents, a
//!   token or a password. All network and file work runs off the main thread.

pub mod md5;
pub mod memory;
pub mod places;
pub mod rules;
pub mod server;
pub mod history; // Core 3.1.0: the Saves page, where a save came from, going back (boards M31Saves, M31Travel)
pub mod handhelds; // Core 3.1.0: the Handhelds page (board M31Handhelds)

use rules::{LocalView, Outcome, Phase, Pick, Question, Sent, ServerView};
use serde::Serialize;
use std::collections::HashMap;
use std::path::{Path, PathBuf};
use std::sync::Mutex;
use std::time::SystemTime;
use tauri::{AppHandle, Emitter, Manager};

fn log(line: &str) { crate::log::info(&format!("[core:saves] {line}")); }
fn warn(line: &str) { crate::log::warn(&format!("[core:saves] {line}")); }

/// What happened, for the page.
#[derive(Serialize, Clone, Debug, Default)]
#[serde(rename_all = "camelCase")]
pub struct Answer {
    pub id: String,
    /// "skip" (sync is off, or this game doesn't sync), "done" (nothing more to do), "ask" (a question for him),
    /// "failed" (nothing was replaced).
    pub state: &'static str,
    pub question: Option<&'static str>,
    pub title: String,
    /// One plain line on what happened or why not.
    pub line: String,
    /// When RomM's save was stored and when this PC's was written (unix seconds), for the question's rows.
    pub romm_at: Option<i64>,
    pub pc_at: Option<i64>,
    /// Core 3.1.0: where RomM's save came from, in the screens' words ("Thor"), when RomM's record says (history.rs).
    pub from: Option<String>,
}

fn answer(id: &str, state: &'static str, title: &str, line: impl Into<String>) -> Answer {
    Answer { id: id.to_owned(), state, title: title.to_owned(), line: line.into(), ..Answer::default() }
}

struct Prefs { on: bool, address: String, backup_folder: String }

fn prefs(app: &AppHandle) -> Prefs {
    let settings = super::romm::settings_of(app).ok();
    let eternal = settings.as_ref().and_then(|settings| settings.aster.as_ref()).and_then(|aster| aster.get("eternal")).cloned()
        .unwrap_or_default();
    let text = |key: &str| eternal.get(key).and_then(serde_json::Value::as_str).unwrap_or_default().to_owned();
    Prefs { on: eternal.get("saveSync").and_then(serde_json::Value::as_bool) == Some(true), address: text("rommUrl"), backup_folder: text("backupFolder") }
}

/// A game Core can sync.
struct Target {
    title: String,
    rom_id: u64,
    preset: String,
    kind: places::Kind,
    program: PathBuf,
    rom: PathBuf,
    /// The RetroArch core that plays it, as its file is named (3.3.0).
    core: Option<String>,
}

/// The game's ROM, emulator and RomM id, or why it doesn't sync.
fn target(app: &AppHandle, id: &str, address: &str) -> Result<Target, (String, String)> {
    let played = {
        let state = app.state::<crate::store::AppState>();
        let user = state.user.lock().unwrap_or_else(|e| e.into_inner());
        crate::emulators::core_saves::played(&user, id)
    };
    let Some(played) = played else { return Err((String::new(), "not an emulated game".into())) };
    let title = played.title.clone();
    let kind = places::kind_for(&played.preset, played.platform.as_deref()).map_err(|why| (title.clone(), why.to_owned()))?;
    let known = memory::get().games.get(id).and_then(|game| game.rom_id);
    let rom_id = match known {
        Some(rom_id) => rom_id,
        None => {
            let platform = played.platform.clone().ok_or_else(|| (title.clone(), "Core doesn't know its console".to_owned()))?;
            let file = played.rom.file_name().map(|name| name.to_string_lossy().to_lowercase()).unwrap_or_default();
            let games = tauri::async_runtime::block_on(super::romm::games(address, false)).map_err(|error| (title.clone(), error))?;
            games.iter().find(|game| game.console == platform && game.file_name.to_lowercase() == file).map(|game| game.id)
                .ok_or_else(|| (title.clone(), "this file isn't on your RomM server, so its save stays here".to_owned()))?
        }
    };
    Ok(Target { title, rom_id, preset: played.preset, kind, program: played.executable, rom: played.rom, core: played.core })
}

// ---- This PC's side ----

/// `locked`: the save is there but couldn't be read, so nothing may take its place (3.3.0).
struct Disk { path: PathBuf, kept: PathBuf, late: Option<Late>, locked: bool }

/// Core 3.1.0 (board M31Travel, "Up to 20 seconds of waiting, then the game starts anyway with the save on this TV"): one
/// launch's mark that it stopped waiting for RomM. That launch's late sync never downloads (RomM's optimistic download would
/// count this PC as having its save) and never writes over the save the game opened: the check and the write happen under
/// the mark's lock, so either the save landed before the game started or it waits for next time. Review fix: the mark was
/// one list per game id, which the next launch's sync of the same game cleared while a late one was still running.
type Late = std::sync::Arc<Mutex<bool>>;

const LATE_LINE: &str = "the game already started with this PC's save, so RomM's waits for next time";

fn is_late(late: Option<&Late>) -> bool { late.is_some_and(|late| *late.lock().unwrap_or_else(|e| e.into_inner())) }

/// How long a launch waits for a newer save.
pub const WAIT_BEFORE_PLAY: std::time::Duration = std::time::Duration::from_secs(20);

/// Core 3.1.0: the games syncing right now, for the Saves list's "Sending".
static SYNCING: Mutex<Vec<String>> = Mutex::new(Vec::new());
struct Syncing(String);
impl Syncing {
    fn start(id: &str) -> Syncing { SYNCING.lock().unwrap_or_else(|e| e.into_inner()).push(id.to_owned()); Syncing(id.to_owned()) }
}
impl Drop for Syncing {
    fn drop(&mut self) {
        let mut list = SYNCING.lock().unwrap_or_else(|e| e.into_inner());
        if let Some(at) = list.iter().position(|entry| *entry == self.0) { list.remove(at); }
    }
}

impl Disk {
    /// Core 3.4.0 (code check 59): the game's id is part of the name, so two games with one title (the same game on two
    /// consoles) never share their kept saves.
    fn kept_folder(id: &str, title: &str) -> PathBuf {
        let tag: String = id.chars().map(|ch| if ch.is_ascii_alphanumeric() || matches!(ch, '-' | '_') { ch } else { '_' }).take(40).collect();
        Self::title_folder(title).with_file_name(format!("{} [{tag}]", Self::title_name(title)))
    }
    fn title_name(title: &str) -> String {
        let name: String = title.chars().map(|ch| if ch.is_alphanumeric() || matches!(ch, ' ' | '-' | '_' | '.') { ch } else { '_' })
            .collect::<String>().trim().trim_matches('.').chars().take(80).collect();
        if name.is_empty() { "game".into() } else { name }
    }
    /// The folder before 3.4.0 (title only): still read, but only when no other game has that title.
    fn title_folder(title: &str) -> PathBuf {
        memory::folder().unwrap_or_else(std::env::temp_dir).join("kept").join(Self::title_name(title))
    }
}

fn modified(meta: &std::fs::Metadata) -> i64 {
    meta.modified().ok().and_then(|at| at.duration_since(SystemTime::UNIX_EPOCH).ok()).map_or(0, |at| at.as_secs() as i64)
}

/// Core 3.3.0: written and on the disk before it's put in place, so a power cut never leaves an empty save under the right name.
fn flushed(path: &Path, bytes: &[u8]) -> std::io::Result<()> {
    use std::io::Write;
    let mut file = std::fs::File::create(path)?;
    file.write_all(bytes)?;
    file.sync_all()
}

impl rules::Local for Disk {
    fn read(&mut self) -> Option<(Vec<u8>, LocalView)> {
        let meta = std::fs::metadata(&self.path).ok().filter(|meta| meta.is_file() && meta.len() <= 256 * 1024 * 1024)?;
        let read = std::fs::read(&self.path);
        self.locked = read.is_err();
        let bytes = read.ok()?;
        Some((bytes.clone(), LocalView { hash: md5::hex(&bytes), modified: modified(&meta) }))
    }
    fn write(&mut self, bytes: &[u8]) -> Result<(), String> {
        let late = self.late.as_ref().map(|late| late.lock().unwrap_or_else(|e| e.into_inner()));
        if late.as_deref().copied() == Some(true) { return Err(LATE_LINE.into()); }
        if self.locked { return Err("this PC's save is in use and couldn't be read, so it isn't replaced".into()); }
        let parent = self.path.parent().ok_or("no folder for the save")?;
        if crate::eternal::core_folders::is_onedrive(parent) { return Err("this emulator keeps its saves in OneDrive, where Core never writes".into()); } // Core 3.3.0
        std::fs::create_dir_all(parent).map_err(|error| format!("couldn't make the save folder ({error})"))?;
        let name = self.path.file_name().map(|name| name.to_string_lossy().into_owned()).unwrap_or_default();
        let fresh = parent.join(format!(".{name}.core-new"));
        flushed(&fresh, bytes).map_err(|error| format!("couldn't write the save ({error})"))?;
        std::fs::rename(&fresh, &self.path).map_err(|error| format!("couldn't put the save in place ({error}); is the emulator open?"))
    }
    fn keep(&mut self, bytes: &[u8], from: &str) -> Result<(), String> {
        std::fs::create_dir_all(&self.kept).map_err(|error| format!("couldn't make the kept folder ({error})"))?;
        let name = self.path.file_name().map(|name| name.to_string_lossy().into_owned()).unwrap_or_else(|| "save".into());
        let copy = self.kept.join(format!("{}-{from}-{name}", crate::model::now()));
        flushed(&copy, bytes).map_err(|error| format!("couldn't keep a copy ({error})"))?;
        log(&format!("kept a copy of the {} save in {}", if from == "pc" { "PC's" } else { "RomM" }, copy.display()));
        Ok(())
    }
    fn now(&self) -> i64 { crate::model::now() }
}

// ---- RomM's side ----

struct Romm { session: server::Session, rom_id: u64, file_name: String, emulator: String, size: u64, sync: Option<u64>, done: u32, failed: u32,
    /// Core 3.1.0: the launch screen's progress (before play only): the page hears `core-saves-progress` while a save comes down.
    progress: Option<(AppHandle, String)>,
    /// RomM's last answer for this game, and where its save came from once Core asked (history.rs).
    last: Option<ServerView>,
    came_from: Option<(String, &'static str)>,
    own: Option<String>,
    /// The launch's mark (before play only): once it stopped waiting, nothing comes down.
    late: Option<Late> }

/// Core 3.1.0 (boards M31Travel, M31Motion "A save travels"): what the launch screen shows. Sent only while a save really
/// moves: "fetching" before the download, "arrived" after it.
#[derive(Serialize, Clone, Debug)]
#[serde(rename_all = "camelCase")]
pub struct Progress { pub id: String, pub stage: &'static str, pub from: Option<String>, pub kind: Option<&'static str>, pub at: Option<i64>, pub pc_at: Option<i64> }

impl rules::Remote for Romm {
    fn negotiate(&mut self, local: Option<&LocalView>) -> Result<ServerView, String> {
        let listed = server::Listed { rom_id: self.rom_id, file_name: &self.file_name, emulator: &self.emulator, view: local, size: self.size };
        let (view, sync) = tauri::async_runtime::block_on(server::negotiate(&self.session, &listed))?;
        self.last = Some(view.clone());
        if let Some(old) = self.sync.replace(sync.unwrap_or_default()).filter(|old| *old != 0) {
            tauri::async_runtime::block_on(server::complete(&self.session, old, self.done, self.failed));
        }
        Ok(view)
    }
    fn download(&mut self, save_id: u64) -> Result<Vec<u8>, String> {
        if is_late(self.late.as_ref()) { return Err(LATE_LINE.into()); }
        if let Some((app, id)) = self.progress.clone() {
            self.came_from = tauri::async_runtime::block_on(history::came_from(&self.session, self.own.as_deref(), save_id));
            let at = self.last.as_ref().and_then(|view| view.updated_at);
            let (from, kind) = self.came_from.clone().map_or((None, None), |(name, kind)| (Some(name), Some(kind)));
            let _ = app.emit_to("main", "core-saves-progress", Progress { id: id.clone(), stage: "fetching", from: from.clone(), kind, at, pc_at: None });
            let result = tauri::async_runtime::block_on(server::download(&self.session, save_id, self.sync.filter(|id| *id != 0)));
            if result.is_ok() { self.done += 1 } else { self.failed += 1 }
            let stage = if result.is_ok() { "arrived" } else { "stopped" };
            let _ = app.emit_to("main", "core-saves-progress", Progress { id, stage, from, kind, at, pc_at: None });
            return result;
        }
        let result = tauri::async_runtime::block_on(server::download(&self.session, save_id, self.sync.filter(|id| *id != 0)));
        if result.is_ok() { self.done += 1 } else { self.failed += 1 }
        result
    }
    fn upload(&mut self, bytes: &[u8], hash: &str) -> Result<Sent, String> {
        let result = tauri::async_runtime::block_on(server::upload(&self.session, self.rom_id, self.sync.filter(|id| *id != 0), &self.file_name, bytes, hash));
        if matches!(result, Ok(Sent::Taken)) { self.done += 1 } else { self.failed += 1 }
        result
    }
}

impl Drop for Romm {
    fn drop(&mut self) {
        if let Some(sync) = self.sync.filter(|id| *id != 0) {
            tauri::async_runtime::block_on(server::complete(&self.session, sync, self.done, self.failed));
        }
    }
}

fn device(app: &AppHandle, address: &str) -> Result<String, String> {
    if let Some(id) = memory::get().device_id { return Ok(id); }
    let version = app.package_info().version.to_string();
    let id = tauri::async_runtime::block_on(server::register(address, &version))?;
    memory::change(|memory| memory.device_id = Some(id.clone()));
    log("this PC is registered with RomM as a device");
    Ok(id)
}

// ---- Learning which file is the game's save ----

/// The save files of the game's kind when it started, by game, to see which one it wrote (DuckStation, Dolphin).
static STARTED: Mutex<Option<HashMap<String, HashMap<PathBuf, SystemTime>>>> = Mutex::new(None);

fn remember_start(id: &str, kind: places::Kind, program: &Path, rom: &Path) {
    if matches!(kind, places::Kind::RetroArch | places::Kind::BesideRom) { return; }
    let snapshot = places::snapshot(kind, &places::folders(kind, program, rom));
    STARTED.lock().unwrap_or_else(|e| e.into_inner()).get_or_insert_with(HashMap::new).insert(id.to_owned(), snapshot);
}

fn learn(id: &str, target: &Target) -> Option<PathBuf> {
    let before = STARTED.lock().unwrap_or_else(|e| e.into_inner()).as_ref().and_then(|map| map.get(id).cloned())?;
    let after = places::snapshot(target.kind, &places::folders(target.kind, &target.program, &target.rom));
    let found = places::written_during(&before, &after)?;
    log(&format!("{}: its save is {} (the one file it wrote)", target.title, found.file_name().map(|name| name.to_string_lossy()).unwrap_or_default()));
    Some(found)
}

// ---- One sync ----

fn question_line(question: Question) -> &'static str {
    match question {
        Question::BothChanged => "this PC and RomM both changed this save since the last sync",
        Question::FirstSync => "the first sync of this game, and the two saves differ",
        Question::ServerOlder => "RomM offers a save that looks older than this PC's",
        Question::FirstSend => "the first time this game's save would go to RomM",
        Question::NewerThanSuspended => "RomM has a newer save than the suspended game",
    }
}

/// One sync at a time: a quit, a suspend and his answer never work on the same save at once.
static ONE_AT_A_TIME: Mutex<()> = Mutex::new(());

/// One sync of one game, blocking (run it with spawn_blocking). `pick`: his answer to a question.
fn run(app: &AppHandle, id: &str, phase: Phase, pick: Option<Pick>, late: Option<Late>) -> Answer {
    super::two_screen_saves::wait(id); // Core 3.3.0 (S1): a DS game's save comes back from melonDS before RomM hears of it
    let _turn = ONE_AT_A_TIME.lock().unwrap_or_else(|e| e.into_inner());
    let _syncing = Syncing::start(id);
    run_locked(app, id, phase, pick, late)
}

fn run_locked(app: &AppHandle, id: &str, phase: Phase, pick: Option<Pick>, late: Option<Late>) -> Answer {
    let prefs = prefs(app);
    if !prefs.on { return answer(id, "skip", "", "save syncing is off"); }
    let memory_now = memory::get();
    let point_kept = memory_now.backup_point.as_deref().is_some_and(|point| super::backup::point_exists(&prefs.backup_folder, point));
    if !point_kept {
        warn("not syncing: the restore point made before the first sync is missing; turn syncing off and on to make it again");
        // Core 3.4.0 (code check note): said, not skipped quietly; syncing stays stopped until the point is made again.
        return answer(id, "failed", "", "the restore point before the first sync is missing; turn save syncing off and on to make it again");
    }
    // Core 3.5.0 (N0192 + N1322): a new RomM server starts fresh; the old game and device ids go to a backup first.
    if !memory::follow_server(&prefs.address) {
        return answer(id, "failed", "", "the RomM server changed and the old record couldn't be backed up, so nothing was synced");
    }
    let target = match target(app, id, &prefs.address) {
        Ok(target) => target,
        Err((title, why)) => {
            if !title.is_empty() { log(&format!("{title}: not synced, {why}")); }
            return answer(id, "skip", &title, why);
        }
    };
    if phase == Phase::BeforePlay { remember_start(id, target.kind, &target.program, &target.rom); }
    let device = match device(app, &prefs.address) {
        Ok(device) => device,
        Err(error) => { warn(&format!("{}: RomM didn't register this PC: {error}", target.title)); return answer(id, "failed", &target.title, error); }
    };
    let session = match server::Session::new(&prefs.address, device) {
        Ok(session) => session,
        Err(error) => return answer(id, "failed", &target.title, error),
    };
    let record = memory_now.games.get(id).cloned().unwrap_or_default();
    let learned = places::remembered(target.kind, &target.program, &target.rom, record.file.as_deref()) // Core 3.3.0
        .or_else(|| (phase == Phase::AfterPlay).then(|| learn(id, &target)).flatten());
    let mut path = places::save_file(target.kind, &target.program, &target.rom, target.core.as_deref(), learned.as_deref(), None);
    let progress = (phase == Phase::BeforePlay && pick.is_none()).then(|| (app.clone(), id.to_owned()));
    let mut remote = Romm { session, rom_id: target.rom_id, file_name: String::new(), emulator: target.preset.clone(), size: 0, sync: None, done: 0, failed: 0,
        progress, last: None, came_from: None, own: memory_now.device_id.clone(), late: late.clone() };
    if path.is_none() {
        // The rule can't name the file yet: RomM's own name for its save, if it has one.
        let server_name = rules::Remote::negotiate(&mut remote, None).ok().and_then(|view| view.file_name);
        path = places::save_file(target.kind, &target.program, &target.rom, target.core.as_deref(), None, server_name.as_deref());
    }
    let Some(path) = path else {
        log(&format!("{}: no save on RomM or this PC yet; Core learns its file the first time it's played here", target.title));
        return answer(id, "done", &target.title, "no save yet");
    };
    // Core 3.3.0: a save that's there but can't be read must not count as none: RomM's would take its place without a copy.
    if path.is_file() && std::fs::File::open(&path).is_err() {
        warn(&format!("{}: this PC's save is in use and can't be read; nothing was synced", target.title));
        return answer(id, "failed", &target.title, "this PC's save is in use");
    }
    remote.file_name = path.file_name().map(|name| name.to_string_lossy().into_owned()).unwrap_or_default();
    remote.size = std::fs::metadata(&path).map(|meta| meta.len()).unwrap_or(0);
    let mut disk = Disk { path: path.clone(), kept: Disk::kept_folder(id, &target.title), late, locked: false };
    let mut known = rules::Known { baseline: record.baseline.clone(), baseline_at: record.baseline_at, chosen: record.chosen, unconfirmed: record.unconfirmed };
    let outcome = match pick {
        Some(pick) => rules::apply(pick, &mut known, &mut remote, &mut disk),
        None => rules::step(phase, &mut known, &mut remote, &mut disk),
    };
    let server_view = if matches!(outcome, Outcome::Asked(_)) { rules::Remote::negotiate(&mut remote, rules::Local::read(&mut disk).map(|(_, view)| view).as_ref()).ok() } else { None };
    // Core 3.1.0: where RomM's save came from, for the question's card ("The Thor") and the Saves page.
    let asked_from = server_view.as_ref().and_then(|view| view.save_id)
        .and_then(|save_id| tauri::async_runtime::block_on(history::came_from(&remote.session, remote.own.as_deref(), save_id)));
    let came_from = remote.came_from.clone();
    let server_at = remote.last.as_ref().and_then(|view| view.updated_at);
    drop(remote);
    let pc_at = std::fs::metadata(&path).ok().map(|meta| modified(&meta));
    let now = crate::model::now();
    let title = target.title.clone();
    let (state, question, line): (&'static str, Option<Question>, String) = match &outcome {
        Outcome::InSync => ("done", None, "in step with RomM".into()),
        Outcome::Downloaded(why) => ("done", None, format!("brought RomM's save down: {why}")),
        Outcome::Uploaded(why) => ("done", None, format!("sent this PC's save to RomM: {why}")),
        Outcome::Asked(question) => ("ask", Some(*question), format!("asking: {}", question_line(*question))),
        Outcome::Waited(why) => ("done", None, (*why).to_owned()),
        Outcome::Failed(why) => ("failed", None, format!("nothing replaced: {why}")),
    };
    let direction = match phase { Phase::BeforePlay => "before play", Phase::AfterPlay => "after play", Phase::BeforeResume => "before resume" };
    let picked = pick.map(|pick| format!(", his pick: {pick:?}")).unwrap_or_default();
    if state == "failed" { warn(&format!("{title} ({direction}{picked}): {line}")); } else { log(&format!("{title} ({direction}{picked}): {line}")); }
    memory::change(|memory| {
        let game = memory.games.entry(id.to_owned()).or_default();
        game.title = title.clone();
        game.rom_id = Some(target.rom_id);
        game.preset = target.preset.clone();
        if learned.is_some() || !matches!(target.kind, places::Kind::RetroArch | places::Kind::BesideRom) { game.file = Some(path.to_string_lossy().into_owned()); }
        game.baseline = known.baseline.clone();
        game.baseline_at = known.baseline_at;
        game.chosen = known.chosen;
        if known.unconfirmed && !game.unconfirmed { warn(&format!("{title}: RomM's save came down but wasn't written; nothing goes up by itself until they agree")); }
        game.unconfirmed = known.unconfirmed;
        match question {
            Some(question) => { game.pending = Some(question.id().to_owned()); game.pending_at = now; }
            None if state == "done" => game.pending = None,
            None => {}
        }
        game.last = line.clone();
        game.last_at = now;
        // Core 3.1.0: the session's start, the saves this PC sent, and where the save in use came from (the Saves page).
        if phase == Phase::BeforePlay && pick.is_none() { game.started_at = now; }
        match &outcome {
            Outcome::Uploaded(_) => {
                if let Some(hash) = known.baseline.clone() { game.note_sent(&hash, now); }
                game.from = Some("This TV".into());
                game.from_at = pc_at.unwrap_or(now);
            }
            Outcome::Downloaded(_) => {
                game.from = came_from.as_ref().map(|(name, _)| name.clone());
                game.from_at = server_at.unwrap_or(now);
            }
            _ => {}
        }
    });
    Answer {
        id: id.to_owned(), state, question: question.map(Question::id), title, line,
        romm_at: server_view.and_then(|view| view.updated_at), pc_at, from: asked_from.map(|(name, _)| name),
    }
}

async fn run_off_thread(app: AppHandle, id: String, phase: Phase, pick: Option<Pick>) -> Answer {
    let fallback = id.clone();
    tauri::async_runtime::spawn_blocking(move || run(&app, &id, phase, pick, None)).await
        .unwrap_or_else(|_| answer(&fallback, "failed", "", "the sync stopped unexpectedly"))
}

/// resume.rs, after a game is suspended: this PC's save goes up in the background; a question reaches the page.
pub fn after_suspend(app: &AppHandle, id: &str) {
    let (app, id) = (app.clone(), id.to_owned());
    tauri::async_runtime::spawn(async move {
        let answer = run_off_thread(app.clone(), id, Phase::AfterPlay, None).await;
        if answer.state == "ask" || answer.state == "failed" || answer.line.starts_with("sent this PC's save") { let _ = app.emit_to("main", "core-saves-answer", &answer); }
    });
}

// ---- Commands ----

#[derive(Serialize, Clone, Debug, Default)]
#[serde(rename_all = "camelCase")]
pub struct GameStatus { pub id: String, pub title: String, pub last: String, pub last_at: i64, pub pending: Option<String> }

#[derive(Serialize, Clone, Debug, Default)]
#[serde(rename_all = "camelCase")]
pub struct Status {
    /// The restore point made before the first sync is there.
    pub backup_point: Option<String>,
    pub registered: bool,
    /// Newest first, at most 40.
    pub games: Vec<GameStatus>,
}

fn status_now() -> Status {
    let memory = memory::get();
    let mut games: Vec<GameStatus> = memory.games.iter().map(|(id, game)| GameStatus {
        id: id.clone(), title: game.title.clone(), last: game.last.clone(), last_at: game.last_at, pending: game.pending.clone(),
    }).collect();
    games.sort_by(|a, b| b.last_at.cmp(&a.last_at));
    games.truncate(40);
    Status { backup_point: memory.backup_point, registered: memory.device_id.is_some(), games }
}

#[tauri::command]
pub async fn saves_status() -> Status { tauri::async_runtime::spawn_blocking(status_now).await.unwrap_or_default() }

/// Turning syncing on: the restore point of every emulator's saves comes first, and is kept for good. The page turns the
/// switch on only when this answers.
#[tauri::command]
pub async fn saves_turn_on(app: AppHandle) -> Result<Status, String> {
    tauri::async_runtime::spawn_blocking(move || {
        let prefs = prefs(&app);
        let memory = memory::get();
        if let Some(point) = memory.backup_point.as_deref().filter(|point| super::backup::point_exists(&prefs.backup_folder, point)) {
            log(&format!("turned on; the restore point before the first sync ({point}) is still kept"));
            return Ok(status_now());
        }
        let emulators: Vec<super::backup::EmulatorPlace> = {
            let state = app.state::<crate::store::AppState>();
            let user = state.user.lock().unwrap_or_else(|e| e.into_inner());
            crate::emulators::core_saves::places(&user.settings)
        };
        let version = app.package_info().version.to_string();
        let point = super::backup::keep_before_sync(&version, &prefs.backup_folder, &emulators)?;
        if !memory::change(|memory| memory.backup_point = Some(point.id.clone())) {
            return Err("Core couldn't note the restore point, so syncing stays off".into());
        }
        Ok(status_now())
    }).await.map_err(|_| "Couldn't make the restore point".to_owned())?
}

/// Before a game starts. Core 3.1.0 (board M31Travel): waits up to WAIT_BEFORE_PLAY for RomM, then answers "late" and the
/// game starts with this PC's save; the sync may finish in the background but can no longer write the save (GAVE_UP).
#[tauri::command]
pub async fn saves_before_play(app: AppHandle, id: String) -> Answer {
    let late: Late = std::sync::Arc::new(Mutex::new(false));
    let task = tauri::async_runtime::spawn_blocking({
        let (app, id, late) = (app.clone(), id.clone(), late.clone());
        move || run(&app, &id, Phase::BeforePlay, None, Some(late))
    });
    match tokio::time::timeout(WAIT_BEFORE_PLAY, task).await {
        Ok(Ok(answer)) => answer,
        Ok(Err(_)) => answer(&id, "failed", "", "the sync stopped unexpectedly"),
        Err(_) => {
            // Waits only for a save write already under way (it then landed before the game starts).
            let _ = tauri::async_runtime::spawn_blocking(move || *late.lock().unwrap_or_else(|e| e.into_inner()) = true).await;
            let title = memory::get().games.get(&id).map(|game| game.title.clone()).unwrap_or_default();
            warn(&format!("{title} (before play): RomM didn't answer within {} s; the game starts with this PC's save", WAIT_BEFORE_PLAY.as_secs()));
            answer(&id, "late", &title, "RomM didn't answer in time")
        }
    }
}

#[tauri::command]
pub async fn saves_after_play(app: AppHandle, id: String) -> Answer { run_off_thread(app, id, Phase::AfterPlay, None).await }

#[tauri::command]
pub async fn saves_before_resume(app: AppHandle, id: String) -> Answer { run_off_thread(app, id, Phase::BeforeResume, None).await }

/// His answer: "server", "local", "send" or "later".
#[tauri::command]
pub async fn saves_choose(app: AppHandle, id: String, pick: String) -> Result<Answer, String> {
    let pick = Pick::parse(&pick).ok_or("Unknown choice")?;
    // Core 3.4.0 (code check, new item): a question raised after a suspend (after_suspend) can be answered while the game
    // still waits suspended or runs: RomM's save would be written under it, and the game would write its own back over it.
    if pick == Pick::UseServer && crate::eternal::resume::in_use(&app, &id) {
        log(&format!("{id}: RomM's save not brought down: the game is still open or suspended"));
        return Err("Close the game first, then choose RomM's save.".into());
    }
    if pick == Pick::Later {
        log(&format!("{}: he'll decide later; nothing changed on either side", memory::get().games.get(&id).map(|game| game.title.clone()).unwrap_or_default()));
        return Ok(answer(&id, "done", "", "decided later"));
    }
    Ok(run_off_thread(app, id, Phase::BeforePlay, Some(pick)).await)
}

// ---- Core 3.1.0: the Saves page and the Handhelds page (history.rs, handhelds.rs) ----

/// A game's file, its RomM id, its save on this PC and its kept folder, or why it doesn't sync.
fn place_of(app: &AppHandle, id: &str, address: &str) -> Result<history::Place, (String, String)> {
    let target = target(app, id, address)?;
    let record = memory::get().games.get(id).cloned().unwrap_or_default();
    let learned = places::remembered(target.kind, &target.program, &target.rom, record.file.as_deref()); // Core 3.3.0
    let file = places::save_file(target.kind, &target.program, &target.rom, target.core.as_deref(), learned.as_deref(), None);
    // The old title-only folder counts only when this is the one game with that title (code check 59).
    let shared = memory::get().games.iter().any(|(other, game)| other != id && Disk::title_name(&game.title) == Disk::title_name(&target.title));
    let old = Disk::title_folder(&target.title);
    let also = (!shared && old.is_dir()).then_some(old);
    Ok(history::Place { kept: Disk::kept_folder(id, &target.title), also, title: target.title, rom_id: target.rom_id, file })
}

/// Works on a game's save file with the same rules (and the same one-at-a-time lock) as a sync.
fn with_save_file<T>(id: &str, path: &Path, kept: &Path, work: impl FnOnce(&mut Disk) -> Result<T, String>) -> Result<T, String> {
    super::two_screen_saves::wait(id); // Core 3.3.0 (S1)
    let _turn = ONE_AT_A_TIME.lock().unwrap_or_else(|e| e.into_inner());
    let mut disk = Disk { path: path.to_owned(), kept: kept.to_owned(), late: None, locked: false };
    work(&mut disk)
}

#[tauri::command]
pub async fn saves_history(app: AppHandle, id: String) -> history::History {
    let fallback = id.clone();
    tauri::async_runtime::spawn_blocking(move || history::history(&app, &id)).await
        .unwrap_or_else(|_| history::History { id: fallback, ..history::History::default() })
}

/// Hold A on a save (the page asked first that the game is closed).
#[tauri::command]
pub async fn saves_go_back(app: AppHandle, id: String, key: String, from: String, at: i64) -> history::WentBack {
    tauri::async_runtime::spawn_blocking(move || history::go_back(&app, &id, &key, &from, at)).await
        .unwrap_or_else(|_| history::WentBack { state: "failed", line: "Going back stopped unexpectedly; nothing changed".into(), answer: None })
}

#[tauri::command]
pub async fn saves_overview() -> Vec<history::GameRow> {
    tauri::async_runtime::spawn_blocking(|| {
        let sending = SYNCING.lock().unwrap_or_else(|e| e.into_inner()).clone();
        history::overview(&sending)
    }).await.unwrap_or_default()
}
