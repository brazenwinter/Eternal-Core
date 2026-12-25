//! Core 3.3.0: the original Xbox from xemu to xbased and back, at his press (eternal/emu_move.rs has the commands). Aster's
//! move (xbased_setup.rs) changes his xemu setup in place, so what it was is noted here first: its program, options and
//! folders, never a save. Going back puts exactly that on the same setups and points their games at xemu again; xemu, its
//! hard disk image and everything saved in xbased stay on disk. Declared inside emulators.rs, as saves_target.rs is, for
//! the launcher's own matching of games to setups.

use super::*;
use serde_json::{json, Value};

/// What a setup needs to play with xemu again.
const FIELDS: [&str; 8] = ["preset", "name", "executable", "arguments", "extensions", "kind", "autoSystemFiles", "biosFolder"];

#[derive(Serialize, Deserialize, Clone, Debug, Default)]
#[serde(rename_all = "camelCase", default)]
pub(crate) struct Before {
    /// The restore point made before the move.
    pub point: Option<String>,
    pub at: i64,
    /// The setups as they were (their id and FIELDS).
    pub profiles: Vec<Value>,
}

fn note() -> PathBuf { crate::emulator_portable::directory().join("xbox-before-xbased.json") }

pub(crate) fn read() -> Option<Before> { serde_json::from_slice(&fs::read(note()).ok()?).ok() }

fn setups(settings: &crate::store::Settings) -> impl Iterator<Item = &Value> {
    settings.aster.as_ref().and_then(|aster| aster.get("emulatorProfiles")).and_then(Value::as_array).into_iter().flatten()
}

fn text<'a>(value: &'a Value, key: &str) -> &'a str { value.get(key).and_then(Value::as_str).unwrap_or_default() }

/// Pure: the xemu setups, as they need to be put back.
fn before(settings: &crate::store::Settings) -> Vec<Value> {
    setups(settings).filter(|profile| text(profile, "preset") == "xemu" && !text(profile, "id").is_empty()).map(|profile| {
        let mut kept = json!({ "id": text(profile, "id") });
        for key in FIELDS { if let Some(value) = profile.get(key) { kept[key] = value.clone(); } }
        kept
    }).collect()
}

/// Notes the xemu setups before the move. An earlier note's setups that aren't here now are kept with them.
pub(crate) fn remember(settings: &crate::store::Settings, point: Option<String>) -> Result<(), String> {
    let mut kept = Before { point, at: crate::model::now(), profiles: before(settings) };
    for old in read().unwrap_or_default().profiles {
        if !kept.profiles.iter().any(|profile| text(profile, "id") == text(&old, "id")) { kept.profiles.push(old); }
    }
    let bytes = serde_json::to_vec_pretty(&kept).map_err(|error| error.to_string())?;
    let part = note().with_extension("part");
    fs::write(&part, bytes).and_then(|()| fs::rename(&part, note())).map_err(|_| "Couldn't note how xemu was set up, so nothing moved".to_owned())
}

/// Forgets the note (nothing moved after all, or it was put back).
pub(crate) fn forget() { let _ = fs::remove_file(note()); }

/// Pure: puts `old` on a setup: its fields come back, and one it didn't have goes.
fn put_back(profile: &mut Value, old: &Value) {
    let Some(object) = profile.as_object_mut() else { return };
    for key in FIELDS {
        match old.get(key) { Some(value) => { object.insert(key.into(), value.clone()); } None => { object.remove(key); } }
    }
}

/// The games here that play through one of these setups.
fn games_of(user: &crate::store::UserData, ids: &[String]) -> usize {
    let profiles = saved_profiles(&user.settings);
    user.custom.iter().filter(|game| game_profile(game, &profiles).is_some_and(|profile| ids.contains(&profile.id))).count()
}

fn ids(settings: &crate::store::Settings, preset: &str) -> Vec<String> {
    setups(settings).filter(|profile| text(profile, "preset") == preset).map(|profile| text(profile, "id").to_owned()).collect()
}

/// What the Xbox page's row needs.
#[derive(Serialize, Clone, Debug, Default, PartialEq)]
#[serde(rename_all = "camelCase")]
pub struct XboxState {
    /// An Xbox setup here plays with xemu, so it can move.
    pub can_move: bool,
    /// The move was made here and xemu is still on this PC, so it can go back.
    pub can_go_back: bool,
    /// The games the move or the way back is about.
    pub games: usize,
}

pub(crate) fn state(user: &crate::store::UserData) -> XboxState {
    let xemu = ids(&user.settings, "xemu");
    if !xemu.is_empty() { return XboxState { can_move: true, can_go_back: false, games: games_of(user, &xemu) }; }
    let moved = ids(&user.settings, "xbased");
    let back: Vec<String> = read().unwrap_or_default().profiles.iter()
        .filter(|old| Path::new(&crate::library::real_path(text(old, "executable"))).is_file())
        .map(|old| text(old, "id").to_owned()).filter(|id| moved.contains(id)).collect();
    XboxState { can_move: false, can_go_back: !back.is_empty(), games: games_of(user, &back) }
}

/// Puts the xemu setups back and points their games at xemu again. Answers how many games play with xemu now.
pub(crate) fn go_back(app: &AppHandle) -> Result<usize, String> {
    let kept = read().ok_or("Core has no note of how xemu was set up")?;
    let state = app.state::<AppState>();
    let mut user = state.user.lock().map_err(|_| "busy")?;
    let was = saved_profiles(&user.settings);
    let (old_settings, old_custom) = (user.settings.clone(), user.custom.clone());
    let mut back = Vec::new();
    if let Some(list) = user.settings.aster.as_mut().and_then(|aster| aster.get_mut("emulatorProfiles")).and_then(Value::as_array_mut) {
        for profile in list.iter_mut().filter(|profile| text(profile, "preset") == "xbased") {
            let id = text(profile, "id").to_owned();
            let Some(old) = kept.profiles.iter().find(|old| text(old, "id") == id) else { continue };
            if !Path::new(&crate::library::real_path(text(old, "executable"))).is_file() { continue; }
            put_back(profile, old);
            back.push(id);
        }
    }
    if back.is_empty() { return Err("xemu isn't where it was, so the games stay with xbased".into()); }
    let now = saved_profiles(&user.settings);
    let mut games = 0;
    for game in user.custom.iter_mut() {
        let Some(id) = game_profile(game, &was).map(|profile| profile.id.clone()).filter(|id| back.contains(id)) else { continue };
        let Some(profile) = now.iter().find(|profile| profile.id == id) else { continue };
        let Some(rom) = game.rom_path.clone() else { continue };
        let Ok(args) = profile.game_arguments(Path::new(&rom)) else { continue };
        game.path = crate::library::real_path(&profile.executable);
        game.args = args;
        games += 1;
    }
    if let Err(error) = state.save_user_checked(&user) {
        user.settings = old_settings;
        user.custom = old_custom;
        return Err(error);
    }
    drop(user);
    forget();
    crate::log::info(&format!("[core:move] original Xbox: {games} games back with xemu at his press; xbased and its saves stay on this PC"));
    Ok(games)
}

#[cfg(test)]
mod tests {
    use super::*;

    fn settings(profiles: Value) -> crate::store::Settings {
        crate::store::Settings { aster: Some(json!({ "emulatorProfiles": profiles })), ..Default::default() }
    }

    #[test]
    fn only_xemu_setups_are_noted_and_come_back_as_they_were() {
        let xemu = json!({ "id": "x1", "preset": "xemu", "name": "My xemu", "executable": "D:/xemu/xemu.exe", "arguments": ["-dvd_path", "{rom}"],
            "extensions": ["iso"], "kind": "files", "biosFolder": "D:/bios", "folder": "D:/roms/xbox" });
        let kept = before(&settings(json!([xemu.clone(), { "id": "p", "preset": "pcsx2", "executable": "x" }])));
        assert_eq!(kept.len(), 1);
        assert!(kept[0].get("folder").is_none(), "the games folder is his to change, so it isn't put back");
        // What Aster's move leaves, with the games folder he changed since.
        let mut moved = json!({ "id": "x1", "preset": "xbased", "name": "xbased", "executable": "C:/c/xbased.exe", "arguments": ["-i", "{rom}"],
            "extensions": ["iso", "xiso"], "kind": "files", "folder": "E:/xbox", "autoSystemFiles": true });
        put_back(&mut moved, &kept[0]);
        assert_eq!(moved["preset"], "xemu");
        assert_eq!(moved["executable"], "D:/xemu/xemu.exe");
        assert_eq!(moved["arguments"], json!(["-dvd_path", "{rom}"]));
        assert_eq!(moved["biosFolder"], "D:/bios");
        assert!(moved.get("autoSystemFiles").is_none());
        assert_eq!(moved["folder"], "E:/xbox");
    }
}
