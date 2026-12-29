//! Core 2.4.0: a start on blank settings never sticks (22 Dec tour, "My core reset itself").
//!
//! Before Aster reads user.json (backup::before_load, one line in lib.rs), Core looks at what it is about to load:
//!
//! - **Missing, not JSON, or JSON that doesn't fit Core's settings** (Aster would set it aside and start on defaults):
//!   Core tries its older copies first, in this order, and puts back the first good one: `user.json.prev`, the daily
//!   copies in `Data\user-copies` (newest first), `latest-settings.json` (and .1, .2) in Core Backups, then the restore
//!   points (newest first). The file it replaces is kept aside, never deleted.
//! - **Readable but blank or emptied** while a good copy exists (setup gone, Core's own block gone or halved): Core
//!   doesn't start fresh and doesn't guess. It holds every settings save and asks "Restore from <time>?" (A restore,
//!   hold A on Start fresh, X for the other copies). Nothing is written until he answers.
//!
//! And everywhere: `user.json.prev`, the daily copies, `latest-settings.json` and restore points never take a copy that
//! looks reset over a good one (`worse_than`), so a blank start can't push the last good copy out.
//!
//! What counts as set up is the same rule as the frontend's (src/eternal/setup/setupMark.ts): guides done, Core's setup
//! mark, or Core's own block filled in.

use serde::Serialize;
use serde_json::{Map, Value};
use std::path::{Path, PathBuf};
use std::sync::Mutex;

const CONFIGURED_ETERNAL_KEYS: usize = 8;
/// Copies bigger than this aren't settings files Core wrote.
const MAX_COPY_BYTES: u64 = 256 * 1024 * 1024;

fn log(text: &str) { crate::log::info(&format!("[core:settings] {text}")); }
fn warn(text: &str) { crate::log::warn(&format!("[core:settings] {text}")); }

/// Settings (user.json's "settings") from a PC that went through Setup.
pub(crate) fn configured(settings: &Value) -> bool {
    let Some(aster) = settings.get("aster") else { return false };
    if aster.get("completedGuides").and_then(Value::as_array).is_some_and(|guides| !guides.is_empty()) { return true; }
    let eternal = aster.get("eternal");
    if eternal.and_then(|e| e.get("setupDone")).and_then(Value::as_bool) == Some(true) { return true; }
    eternal.and_then(Value::as_object).is_some_and(|e| e.len() >= CONFIGURED_ETERNAL_KEYS)
}

/// `new` would lose what `old` has: blank where `old` was set up, or emptied (settings_guard's rule).
pub(crate) fn worse_than(new: &Value, old: &Value) -> bool {
    (configured(old) && !configured(new)) || super::settings_guard::json_looks_reset(old, new)
}

/// The "settings" of a whole user.json, if it's JSON at all.
fn settings_of_file(path: &Path) -> Option<Value> {
    let meta = std::fs::metadata(path).ok()?;
    if !meta.is_file() || meta.len() > MAX_COPY_BYTES { return None; }
    let value: Value = serde_json::from_slice(&std::fs::read(path).ok()?).ok()?;
    value.get("settings").cloned()
}

/// Core 3.4.0: when he last chose "Start fresh" (ms), kept beside user.json. Copies from before it are no measure
/// of the new settings, so they no longer hold saves or keep the copies from moving on; they stay on disk for a
/// manual restore.
const FRESH_MARK: &str = "settings-fresh-start.txt";
static SETTINGS_DIR: Mutex<Option<PathBuf>> = Mutex::new(None);

fn fresh_mark_path() -> PathBuf {
    SETTINGS_DIR.lock().ok().and_then(|dir| dir.clone()).unwrap_or_else(|| crate::paths::get().data().to_path_buf()).join(FRESH_MARK)
}

fn fresh_since() -> i64 {
    std::fs::read_to_string(fresh_mark_path()).ok().and_then(|text| text.trim().parse().ok()).unwrap_or(0)
}

/// Whether the file at `new` would replace a better copy at `old` (store.rs keep_user_copies asks before it copies).
pub(crate) fn file_worse_than(new: &Path, old: &Path) -> bool {
    if modified_ms(old) < fresh_since() { return false; }
    match (settings_of_file(new), settings_of_file(old)) {
        (Some(new), Some(old)) => worse_than(&new, &old),
        (None, Some(old)) => configured(&old),
        _ => false,
    }
}

#[derive(Clone, Copy, Debug, PartialEq, Eq, Serialize)]
#[serde(rename_all = "camelCase")]
pub(crate) enum Kind {
    /// user.json.prev: the whole file, one save back.
    Prev,
    /// Data\user-copies\user-<day>.json: the whole file, once a day.
    Daily,
    /// Core Backups\latest-settings(.1/.2).json: settings only, keys left out.
    Latest,
    /// A restore point's settings.json: settings only, keys left out.
    Point,
}

#[derive(Clone, Debug)]
pub(crate) struct Copy {
    pub id: String,
    pub kind: Kind,
    /// Milliseconds since 1970.
    pub at: i64,
    pub path: PathBuf,
    pub settings: Value,
    /// Game settings, custom games and apps in a whole copy (0 for settings-only copies).
    pub games: usize,
}

impl Copy {
    fn whole(&self) -> bool { matches!(self.kind, Kind::Prev | Kind::Daily) }
}

fn modified_ms(path: &Path) -> i64 {
    std::fs::metadata(path).and_then(|meta| meta.modified()).ok()
        .and_then(|time| time.duration_since(std::time::UNIX_EPOCH).ok())
        .map_or(0, |d| d.as_millis() as i64)
}

/// A whole user.json copy that Core could load as it is.
fn whole_copy(path: &Path, kind: Kind, id: String) -> Option<Copy> {
    let meta = std::fs::metadata(path).ok()?;
    if !meta.is_file() || meta.len() > MAX_COPY_BYTES { return None; }
    let bytes = std::fs::read(path).ok()?;
    // Plain JSON only here (fast, no decryption); the full check runs when a copy is put back (restored_bytes).
    let value: Value = serde_json::from_slice(&bytes).ok()?;
    let settings = value.get("settings")?.clone();
    let games = value.get("meta").and_then(Value::as_object).map_or(0, Map::len);
    Some(Copy { id, kind, at: modified_ms(path), path: path.to_path_buf(), settings, games })
}

/// A settings-only copy (latest-settings, a restore point's settings.json).
fn settings_copy(path: &Path, kind: Kind, id: String, at: i64) -> Option<Copy> {
    let meta = std::fs::metadata(path).ok()?;
    if !meta.is_file() || meta.len() > MAX_COPY_BYTES { return None; }
    let settings: Value = serde_json::from_slice(&std::fs::read(path).ok()?).ok()?;
    if !settings.is_object() { return None; }
    serde_json::from_value::<crate::store::Settings>(settings.clone()).ok()?;
    Some(Copy { id, kind, at, path: path.to_path_buf(), settings, games: 0 })
}

/// Every good older copy, in the order Core tries them: user.json.prev, the daily copies (newest first),
/// latest-settings (newest first), then restore points (newest first). Copies that aren't set up are left out.
pub(crate) fn copies(dir: &Path) -> Vec<Copy> {
    let mut out = Vec::new();
    out.extend(whole_copy(&dir.join("user.json.prev"), Kind::Prev, "prev".into()));
    let mut days: Vec<(u64, PathBuf)> = std::fs::read_dir(dir.join("user-copies")).into_iter().flatten().flatten()
        .filter_map(|entry| {
            let name = entry.file_name().to_string_lossy().to_string();
            name.strip_prefix("user-").and_then(|rest| rest.strip_suffix(".json")).and_then(|n| n.parse().ok()).map(|n| (n, entry.path()))
        }).collect();
    days.sort_by(|a, b| b.0.cmp(&a.0));
    out.extend(days.into_iter().take(14).filter_map(|(day, path)| whole_copy(&path, Kind::Daily, format!("daily-{day}"))));
    let local = super::backup::local_root();
    for (n, name) in ["latest-settings.json", "latest-settings.1.json", "latest-settings.2.json"].iter().enumerate() {
        let path = local.join(name);
        out.extend(settings_copy(&path, Kind::Latest, format!("latest-{n}"), modified_ms(&path)));
    }
    for (point, path) in super::backup::settings_points(dir) {
        out.extend(settings_copy(&path, Kind::Point, format!("point:{}", point.id), point.at.saturating_mul(1000)));
    }
    out.retain(|copy| configured(&copy.settings));
    out
}

#[derive(Clone, Debug, PartialEq, Eq)]
pub(crate) enum Found {
    /// Set up and not emptied: start as usual.
    Fine,
    /// A real first start: no settings and no copies.
    FirstRun,
    /// Missing or unreadable, and a copy was put back on its own (`why`, `copy id`).
    Restored(&'static str, String),
    /// Readable but blank or emptied while a good copy exists: hold saves and ask.
    Held(&'static str),
}

/// What user.json is, before anything loads it.
#[derive(Debug)]
enum State { Missing, Unreadable(&'static str), Settings(Value) }

fn state_of(path: &Path) -> State {
    // Core 3.4.0 (code check 10): only "not there" is missing; a file another program holds for a moment is tried again.
    let bytes = match crate::store::read_retrying(path) {
        Ok(Some(bytes)) => bytes,
        Ok(None) => return State::Missing,
        Err(_) => return State::Unreadable("couldn't be opened"),
    };
    let Ok(value) = serde_json::from_slice::<Value>(&bytes) else { return State::Unreadable("not JSON") };
    if serde_json::from_slice::<crate::store::UserData>(&bytes).is_err() { return State::Unreadable("doesn't fit Core's settings"); }
    match value.get("settings") {
        Some(settings) => State::Settings(settings.clone()),
        None => State::Unreadable("no settings in it"),
    }
}

/// The decision alone (tested): what to do with user.json's state and the copies found.
fn decide(state: &State, copies: &[Copy]) -> Found {
    match state {
        State::Settings(settings) => {
            if let Some(newest) = copies.iter().max_by_key(|copy| copy.at) {
                if worse_than(settings, &newest.settings) { return Found::Held(if configured(settings) { "emptied" } else { "blank" }); }
            }
            if configured(settings) { Found::Fine } else { Found::FirstRun }
        }
        State::Missing | State::Unreadable(_) => match copies.first() {
            Some(copy) => Found::Restored(match state { State::Unreadable(why) => why, _ => "missing" }, copy.id.clone()),
            None => Found::FirstRun,
        },
    }
}

/// The quick look at a normal start: user.json.prev and latest-settings.json only. All the copies are read only when
/// one of these says something's wrong (or the file is blank, missing or unreadable).
fn quick_copies(dir: &Path) -> Vec<Copy> {
    let mut out = Vec::new();
    out.extend(whole_copy(&dir.join("user.json.prev"), Kind::Prev, "prev".into()));
    let latest = super::backup::local_root().join("latest-settings.json");
    out.extend(settings_copy(&latest, Kind::Latest, "latest-0".into(), modified_ms(&latest)));
    out.retain(|copy| configured(&copy.settings));
    out
}

struct Held { reason: &'static str, copies: Vec<Copy> }
static HELD: Mutex<Option<Held>> = Mutex::new(None);

/// Settings saves wait while Core asks whether to put the last good copy back.
pub fn held() -> bool { HELD.lock().map(|held| held.is_some()).unwrap_or(false) }

fn now_ms() -> i64 { crate::model::now().saturating_mul(1000) }

/// Writes a whole file through a temp file, flushed before it takes the original's place.
fn write_through(path: &Path, bytes: &[u8]) -> bool {
    use std::io::Write;
    let tmp = path.with_extension("json.restore-tmp");
    let written = std::fs::File::create(&tmp).and_then(|mut file| { file.write_all(bytes)?; file.sync_all() });
    written.is_ok() && std::fs::rename(&tmp, path).is_ok()
}

/// Every key, token and password stays as it is in `current` (copies keep none).
fn keep_secrets(target: &mut Value, current: &Value) {
    let (Value::Object(target), Value::Object(current)) = (target, current) else { return };
    for (key, value) in current {
        if super::backup::is_secret_key(key) { target.insert(key.clone(), value.clone()); }
        else if let Some(inner) = target.get_mut(key) { keep_secrets(inner, value); }
    }
}

/// The bytes of user.json with `copy` put back. A whole copy goes back as it is; a settings-only copy goes into the
/// current file's other parts (game settings, apps, sign-ins), keeping the current keys.
fn restored_bytes(copy: &Copy, current_file: Option<&Value>) -> Option<Vec<u8>> {
    if copy.whole() {
        let bytes = std::fs::read(&copy.path).ok()?;
        serde_json::from_slice::<crate::store::UserData>(&bytes).ok()?;
        return Some(bytes);
    }
    let mut data = current_file.and_then(Value::as_object).cloned().unwrap_or_default();
    let mut settings = copy.settings.clone();
    if let Some(current) = data.get("settings") { keep_secrets(&mut settings, current); }
    data.insert("settings".into(), settings);
    let bytes = serde_json::to_vec(&Value::Object(data)).ok()?;
    serde_json::from_slice::<crate::store::UserData>(&bytes).ok()?;
    Some(bytes)
}

/// At start, before Aster reads user.json. Puts a good copy back on its own for a missing or unreadable file; holds
/// saves and asks for a blank or emptied one.
pub fn on_start(dir: &Path) -> Found {
    if let Ok(mut known) = SETTINGS_DIR.lock() { *known = Some(dir.to_path_buf()); }
    let user = dir.join("user.json");
    let state = state_of(&user);
    let quick = matches!(&state, State::Settings(settings) if configured(settings));
    let mut copies = if quick { quick_copies(dir) } else { copies(dir) };
    // Core 3.4.0: copies from before "Start fresh" don't count against the settings he has now.
    let since = fresh_since();
    let counted = |copies: &[Copy]| -> Vec<Copy> { copies.iter().filter(|copy| copy.at >= since).cloned().collect() };
    let judged = |copies: &[Copy]| if matches!(state, State::Settings(_)) { decide(&state, &counted(copies)) } else { decide(&state, copies) };
    let mut found = judged(&copies);
    if quick && matches!(found, Found::Held(_)) {
        // Something looks wrong: look at every copy before asking.
        copies = self::copies(dir);
        found = judged(&copies);
    }
    match &found {
        Found::Fine | Found::FirstRun => {}
        Found::Restored(why, _) => {
            let current: Option<Value> = std::fs::read(&user).ok().and_then(|bytes| serde_json::from_slice(&bytes).ok());
            // In order: the first copy that reads back as Core's settings goes in.
            let Some((copy, bytes)) = copies.iter().find_map(|copy| restored_bytes(copy, current.as_ref()).map(|bytes| (copy, bytes))) else {
                warn(&format!("settings were {why}; none of the {} older copies could be read, starting on defaults", copies.len()));
                return Found::FirstRun;
            };
            if user.is_file() {
                // Kept aside exactly as Aster does with a file it can't read: nothing is lost.
                let aside = user.with_extension(format!("corrupt-{}.json", crate::model::now()));
                if std::fs::rename(&user, &aside).is_err() { let _ = std::fs::copy(&user, &aside); }
            }
            if write_through(&user, &bytes) {
                log(&format!("settings were {why}; put back the {} copy ({:?})", copy.id, copy.kind));
                super::backup::note("Your settings file went missing or couldn't be read, so I put back the last good copy I kept.".into());
                return Found::Restored(why, copy.id.clone());
            }
            warn(&format!("settings were {why}; couldn't write the {} copy back", copy.id));
        }
        Found::Held(reason) => {
            log(&format!("settings look {reason} next to {} older cop{}; saves wait until he chooses (newest: {})",
                copies.len(), if copies.len() == 1 { "y" } else { "ies" }, copies.iter().max_by_key(|c| c.at).map_or("", |c| c.id.as_str())));
            *HELD.lock().unwrap() = Some(Held { reason, copies });
        }
    }
    found
}

#[derive(Serialize, Clone, Debug)]
#[serde(rename_all = "camelCase")]
pub struct CopyInfo {
    pub id: String,
    pub kind: Kind,
    /// Milliseconds since 1970.
    pub at: i64,
    /// What's in it that he'd miss, in plain words (no values that could be secret).
    pub contents: Vec<String>,
}

#[derive(Serialize, Clone, Debug, Default)]
#[serde(rename_all = "camelCase")]
pub struct Recovery {
    pub held: bool,
    /// "blank" or "emptied".
    pub reason: String,
    /// The copy Core suggests first, then the others (newest first).
    pub copies: Vec<CopyInfo>,
}

fn contents(copy: &Copy) -> Vec<String> {
    let eternal = copy.settings.pointer("/aster/eternal");
    let field = |name: &str| eternal.and_then(|e| e.get(name));
    let mut out = vec!["Setup finished".to_owned()];
    match field("musicSource").and_then(Value::as_str) {
        Some("youtubeMusic") => out.push("Music on YouTube Music".into()),
        Some("local") => out.push("Music on This PC".into()),
        _ => {}
    }
    if field("padArt").and_then(Value::as_object).is_some_and(|art| !art.is_empty()) { out.push("Core Control pad pictures".into()); }
    if field("pipCorners").is_some_and(|corners| !corners.is_null()) { out.push("Picture in picture corner".into()); }
    if let Some(pins) = field("appPins").and_then(Value::as_array).filter(|pins| !pins.is_empty()) {
        out.push(format!("{} pinned app{}", pins.len(), if pins.len() == 1 { "" } else { "s" }));
    }
    if copy.games > 0 { out.push(format!("Game settings for {} game{}", copy.games, if copy.games == 1 { "" } else { "s" })); }
    if !copy.whole() { out.push("Keys and sign-ins stay as they are now".into()); }
    out
}

/// The suggested copy first: the newest whole copy if it's no more than a day older than the newest copy of any kind
/// (it brings game settings and apps too), else the newest.
fn ordered(copies: &[Copy]) -> Vec<Copy> {
    let mut list = copies.to_vec();
    list.sort_by(|a, b| b.at.cmp(&a.at));
    let newest = list.first().map_or(0, |copy| copy.at);
    if let Some(at) = list.iter().position(|copy| copy.whole() && newest - copy.at <= 86_400_000) {
        let copy = list.remove(at);
        list.insert(0, copy);
    }
    list
}

pub fn recovery() -> Recovery {
    let held = HELD.lock().unwrap();
    match held.as_ref() {
        None => Recovery::default(),
        Some(held) => Recovery {
            held: true,
            reason: held.reason.into(),
            copies: ordered(&held.copies).iter().take(12)
                .map(|copy| CopyInfo { id: copy.id.clone(), kind: copy.kind, at: copy.at, contents: contents(copy) }).collect(),
        },
    }
}

/// Puts the chosen copy back: what's there now is kept aside first, then the copy goes into user.json and into Core's
/// running state. The frontend reloads its page after.
pub fn restore(state: &crate::store::AppState, id: &str) -> Result<(), String> {
    let copy = {
        let held = HELD.lock().unwrap();
        let from_held = held.as_ref().and_then(|held| held.copies.iter().find(|copy| copy.id == id).cloned());
        drop(held);
        from_held.or_else(|| copies(state.dir()).into_iter().find(|copy| copy.id == id)).ok_or("That copy is gone")?
    };
    let user = state.dir().join("user.json");
    let current: Option<Value> = std::fs::read(&user).ok().and_then(|bytes| serde_json::from_slice(&bytes).ok());
    let bytes = restored_bytes(&copy, current.as_ref()).ok_or("That copy can't be read")?;
    let mut data: crate::store::UserData = serde_json::from_slice(&bytes).map_err(|_| "That copy can't be read")?;
    if user.is_file() {
        let _ = std::fs::copy(&user, user.with_extension(format!("reset-{}.json", crate::model::now())));
    }
    {
        let mut live = state.user.lock().unwrap();
        if !write_through(&user, &bytes) { return Err("Couldn't save the settings".into()); }
        carry_over(&live, &mut data);
        *live = data;
        super::store_switch::note(&live.settings.sources);
    }
    *HELD.lock().unwrap() = None;
    if let Some(app) = super::resume::app() { super::store_switch::after_save(app); }
    let when = (now_ms() - copy.at) / 60_000;
    log(&format!("put back the {} copy ({:?}, {when} min old); saves go on", copy.id, copy.kind));
    super::backup::note("Settings put back from Core's last good copy.".into());
    Ok(())
}

/// What no copy can hold: the Ubisoft sign-in lives in Windows' Credential Manager and in memory, never in the file
/// (ubisoft_session.rs), so the one in use stays.
fn carry_over(live: &crate::store::UserData, data: &mut crate::store::UserData) {
    data.accounts.ubisoft_session = live.accounts.ubisoft_session.clone();
    let copied = std::mem::take(&mut data.settings.sources);
    data.settings.sources = super::store_switch::restored(copied, &live.settings.sources); // a copy from before 3.3.0
}

/// He chose to start fresh: saves go on, the older copies stay where they are.
pub fn start_fresh() {
    if HELD.lock().unwrap().take().is_some() {
        // Core 3.4.0: remembered, so the next start doesn't hold his new settings against the old copies again.
        let path = fresh_mark_path();
        let tmp = path.with_extension("txt.tmp");
        if std::fs::write(&tmp, now_ms().to_string()).and_then(|()| std::fs::rename(&tmp, &path)).is_err() {
            warn("couldn't note the fresh start; the next start may ask again");
        }
        log("he chose to start fresh; saves go on, and the older copies stay where they were");
    }
}

#[cfg(test)]
mod tests {
    use super::*;
    use serde_json::json;

    fn set_up() -> Value { json!({"aster": {"completedGuides": ["home"], "eternal": {"setupDone": true, "oled": true}}}) }
    fn blank() -> Value { json!({"aster": {"showDate": true}}) }
    fn copy(id: &str, kind: Kind, at: i64, settings: Value) -> Copy {
        Copy { id: id.into(), kind, at, path: PathBuf::new(), settings, games: 0 }
    }

    #[test]
    fn putting_settings_back_keeps_the_ubisoft_sign_in() {
        let mut live = crate::store::UserData::default();
        live.accounts.ubisoft_session = "session".into();
        let mut data: crate::store::UserData = serde_json::from_value(set_up()).unwrap_or_default();
        assert!(data.accounts.ubisoft_session.is_empty());
        carry_over(&live, &mut data);
        assert_eq!(data.accounts.ubisoft_session, "session");
    }

    #[test]
    fn set_up_means_guides_the_mark_or_a_full_block() {
        assert!(configured(&set_up()));
        assert!(configured(&json!({"aster": {"eternal": {"setupDone": true}}})));
        let full: Map<String, Value> = (0..8).map(|n| (format!("k{n}"), json!(n))).collect();
        assert!(configured(&json!({"aster": {"eternal": full}})));
        assert!(!configured(&blank()));
        assert!(!configured(&json!({"aster": {"eternal": {"oled": true, "healthDisplay": null}}})));
    }

    #[test]
    fn a_blank_start_with_a_good_copy_is_held_never_started_fresh() {
        let copies = vec![copy("prev", Kind::Prev, 10, set_up())];
        assert_eq!(decide(&State::Settings(blank()), &copies), Found::Held("blank"));
        let emptied = json!({"aster": {"eternal": {"a":1,"b":2,"c":3,"d":4,"e":5,"f":6,"g":7,"h":8}}});
        let mut full = set_up();
        for n in 0..20 { full["aster"]["eternal"][format!("k{n}")] = json!(n); }
        assert_eq!(decide(&State::Settings(emptied), &[copy("prev", Kind::Prev, 10, full)]), Found::Held("emptied"));
    }

    #[test]
    fn a_real_first_run_and_a_good_file_start_as_usual() {
        assert_eq!(decide(&State::Settings(blank()), &[]), Found::FirstRun);
        assert_eq!(decide(&State::Missing, &[]), Found::FirstRun);
        assert_eq!(decide(&State::Settings(set_up()), &[copy("prev", Kind::Prev, 10, set_up())]), Found::Fine);
    }

    #[test]
    fn a_missing_or_unreadable_file_takes_the_first_copy_in_order() {
        let copies = vec![copy("prev", Kind::Prev, 5, set_up()), copy("latest-0", Kind::Latest, 9, set_up())];
        assert_eq!(decide(&State::Missing, &copies), Found::Restored("missing", "prev".into()));
        assert_eq!(decide(&State::Unreadable("not JSON"), &copies), Found::Restored("not JSON", "prev".into()));
    }

    #[test]
    fn a_reset_copy_never_replaces_a_good_one() {
        assert!(worse_than(&blank(), &set_up()));
        assert!(!worse_than(&set_up(), &blank()));
        assert!(!worse_than(&set_up(), &set_up()));
        let dir = std::env::temp_dir().join(format!("core-recovery-{}", std::process::id()));
        std::fs::create_dir_all(&dir).unwrap();
        let (good, bad) = (dir.join("good.json"), dir.join("bad.json"));
        std::fs::write(&good, serde_json::to_vec(&json!({"settings": set_up()})).unwrap()).unwrap();
        std::fs::write(&bad, serde_json::to_vec(&json!({"settings": blank()})).unwrap()).unwrap();
        assert!(file_worse_than(&bad, &good));
        assert!(!file_worse_than(&good, &bad));
        let _ = std::fs::remove_dir_all(&dir);
    }

    #[test]
    fn the_suggested_copy_is_a_recent_whole_one() {
        let day = 86_400_000;
        let list = ordered(&[copy("latest-0", Kind::Latest, 10 * day, set_up()), copy("prev", Kind::Prev, 10 * day - 3_600_000, set_up()),
            copy("point:x", Kind::Point, 2 * day, set_up())]);
        assert_eq!(list[0].id, "prev");
        let list = ordered(&[copy("latest-0", Kind::Latest, 10 * day, set_up()), copy("daily-1", Kind::Daily, 5 * day, set_up())]);
        assert_eq!(list[0].id, "latest-0");
    }

    #[test]
    fn a_settings_copy_keeps_the_current_keys_and_the_rest_of_the_file() {
        let current = json!({"settings": {"steamgriddbKey": "kept", "aster": {}}, "meta": {}, "apps": []});
        let mut settings = set_up();
        settings["steamgriddbKey"] = json!("");
        let bytes = restored_bytes(&copy("latest-0", Kind::Latest, 1, settings), Some(&current)).unwrap();
        let back: Value = serde_json::from_slice(&bytes).unwrap();
        assert_eq!(back["settings"]["steamgriddbKey"], "kept");
        assert_eq!(back["settings"]["aster"]["eternal"]["setupDone"], true);
    }

    #[test]
    fn what_a_copy_holds_is_said_without_values() {
        let mut settings = set_up();
        settings["aster"]["eternal"]["musicSource"] = json!("youtubeMusic");
        settings["aster"]["eternal"]["padArt"] = json!({"pad": "lego"});
        let lines = contents(&copy("prev", Kind::Prev, 1, settings));
        assert!(lines.contains(&"Music on YouTube Music".to_owned()));
        assert!(lines.contains(&"Core Control pad pictures".to_owned()));
        assert!(!lines.iter().any(|line| line.contains("lego")));
    }
}
