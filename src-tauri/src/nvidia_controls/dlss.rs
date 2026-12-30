//! «Use the latest DLSS» for one game: the override NVIDIA's driver keeps in its own profile of that game.
//! Ids and values are the ones of NvApiDriverSettings.h in NVIDIA/nvapi (NGX_DLSS_SR_OVERRIDE and its render
//! preset). Nothing is written in the game's folder. What the profile said before is kept, and put back when the
//! option is turned off. A game the driver has no profile for, or that has no DLSS, has no option.
use std::{collections::{BTreeMap, VecDeque}, path::{Path, PathBuf}};

use serde::{Deserialize, Serialize};
use tauri::{AppHandle, Manager};

use super::REJECTED;
use crate::{model::Launch, store::AppState};

const OVERRIDE: u32 = 0x10E4_1E01;
const PRESET: u32 = 0x10E4_1DF3;
/// NVIDIA's «Recommended»: the driver picks the model for each quality level.
const RECOMMENDED: u32 = 0x00FF_FFFF;
/// NVIDIA advises model K on RTX 20 and 30: the newer ones cost them much more.
const MODEL_K: u32 = 11;

/// What the game's profile said by itself before Aster changed it; None where it said nothing.
#[derive(Clone, Copy, Debug, Default, PartialEq, Serialize, Deserialize)]
struct Before {
    over: Option<u32>,
    preset: Option<u32>,
    /// The other way round: the override was the person's own, made in NVIDIA's app for one, and it was switched off here.
    /// It comes back as it was when it is switched on again, with the model they had chosen.
    #[serde(default, skip_serializing_if = "std::ops::Not::not")]
    off: bool,
}
type Journal = BTreeMap<String, Before>;

/// A journal that can't be read is not an empty one: nothing is changed then.
fn read_journal(path: &Path) -> Result<Journal, &'static str> {
    match std::fs::read(path) {
        Ok(bytes) => serde_json::from_slice(&bytes).map_err(|_| REJECTED),
        Err(error) if error.kind() == std::io::ErrorKind::NotFound => Ok(Journal::new()),
        Err(_) => Err(REJECTED),
    }
}

fn save_journal(path: &Path, journal: &Journal) -> Result<(), &'static str> {
    crate::store::write_json(path, journal);
    if read_journal(path)? == *journal { Ok(()) } else { Err(REJECTED) }
}

/// The game's programs, when its folder holds NVIDIA's DLSS library; none otherwise.
fn programs(root: &Path) -> Vec<PathBuf> {
    let (mut found, mut dlss, mut seen) = (Vec::new(), false, 0usize);
    let mut folders = VecDeque::from([(root.to_path_buf(), 0)]);
    'folders: while let Some((folder, depth)) = folders.pop_front() {
        let Ok(entries) = std::fs::read_dir(&folder) else { continue };
        for entry in entries.flatten() {
            seen += 1;
            if seen > 60_000 { break 'folders; }
            let Ok(kind) = entry.file_type() else { continue };
            // Unreal keeps the library eight folders down, in its DLSS plugin.
            if kind.is_dir() { if depth < 10 { folders.push_back((entry.path(), depth + 1)); } continue; }
            let name = entry.file_name().to_string_lossy().to_lowercase();
            if name == "nvngx_dlss.dll" { dlss = true; }
            else if name.ends_with(".exe") && found.len() < 64 && !crate::game_process::helper_image(&name) { found.push(entry.path()); }
        }
    }
    if dlss { found } else { Vec::new() }
}

/// One profile only: the one of a program the store names, else the only one the game's programs have.
fn choose(found: &[(String, bool)]) -> Option<&str> {
    let named = found.iter().any(|(_, known)| *known);
    let mut names = found.iter().filter(|(_, known)| *known || !named).map(|(name, _)| name.as_str());
    let first = names.next()?;
    names.all(|name| name == first).then_some(first)
}

/// The model to ask for on this architecture; None for a card without DLSS (GTX 16 shares its number with RTX 20).
fn preset_for(architecture: u32, implementation: u32) -> Option<u32> {
    match architecture {
        0x190.. => Some(RECOMMENDED),
        0x170..=0x18F => Some(MODEL_K),
        0x160 if !matches!(implementation, 7 | 8) => Some(MODEL_K),
        _ => None,
    }
}

/// The programs of an installed PC game, each with whether the store names it.
fn game_programs(app: &AppHandle, id: &str) -> Option<Vec<(PathBuf, bool)>> {
    let game = app.state::<AppState>().cache.lock().unwrap().library.iter().find(|game| game.id == id).cloned()?;
    if game.is_app() || !game.installed || game.emulation_platform.is_some() || game.source_id.starts_with("emu-") { return None; }
    let root = PathBuf::from(game.install_dir.as_deref()?);
    root.parent()?;
    let file = |path: &str| Path::new(path).file_name().map(|name| name.to_string_lossy().to_lowercase());
    let mut known: Vec<_> = game.exe_names.iter().filter_map(|name| file(name)).collect();
    if let Launch::Exe { path, .. } = &game.launch { known.extend(file(path)); }
    let found: Vec<_> = programs(&root).into_iter().map(|path| {
        let named = path.file_name().is_some_and(|name| known.contains(&name.to_string_lossy().to_lowercase()));
        (path, named)
    }).collect();
    (!found.is_empty()).then_some(found)
}

/// Aster is being uninstalled: every profile it changed says what it said before. What someone else has changed since stays.
pub(crate) fn leave_all(data: &Path) {
    let file = data.join("nvidia-dlss.json");
    let Ok(mut journal) = read_journal(&file) else { return };
    if journal.is_empty() { return; }
    let Some(driver) = driver::Driver::open() else { return };
    if driver.undo(&mut journal).is_ok() { let _ = save_journal(&file, &journal); }
}

/// None: this PC or this game has no such setting, and the option is not shown.
#[tauri::command]
pub async fn nvidia_dlss_status(app: AppHandle, id: String) -> Option<bool> {
    tauri::async_runtime::spawn_blocking(move || {
        // The driver is asked first: without it the game's folder is not read at all.
        drop(driver::Driver::open()?);
        let programs = game_programs(&app, &id)?;
        driver::Driver::open()?.status(&programs)
    }).await.ok().flatten()
}

#[tauri::command]
pub async fn nvidia_dlss_set(app: AppHandle, id: String, on: bool) -> Result<bool, String> {
    tauri::async_runtime::spawn_blocking(move || {
        let programs = game_programs(&app, &id).ok_or(REJECTED)?;
        let journal = app.state::<AppState>().dir().join("nvidia-dlss.json");
        driver::Driver::open().ok_or(REJECTED)?.set(&programs, &journal, on)
    }).await.map_err(|_| REJECTED.to_owned())?.map_err(str::to_owned)
}

#[cfg(not(all(windows, target_arch = "x86_64")))]
mod driver {
    use super::*;
    pub(super) struct Driver;
    impl Driver {
        pub(super) fn open() -> Option<Self> { None }
        pub(super) fn status(&self, _: &[(PathBuf, bool)]) -> Option<bool> { None }
        pub(super) fn set(&self, _: &[(PathBuf, bool)], _: &Path, _: bool) -> Result<bool, &'static str> { Err(REJECTED) }
        pub(super) fn undo(&self, _: &mut Journal) -> Result<(), &'static str> { Err(REJECTED) }
    }
}

#[cfg(all(windows, target_arch = "x86_64"))]
mod driver {
    use std::{ptr::null_mut, sync::MutexGuard};

    use windows_sys::Win32::System::LibraryLoader::{GetProcAddress, LoadLibraryExW, LOAD_LIBRARY_SEARCH_SYSTEM32};

    use super::*;
    use super::super::platform::{blank_setting, values_buffer, DrsSetting, GetFn, Handle, Initialized, Module, Session, SessionFn,
        SettingFn, ValuesFn, ACCESS};

    const SETTING_NOT_FOUND: i32 = -160;
    type Text = [u16; 2048];

    #[repr(C)]
    struct Application { version: u32, predefined: u32, name: Text, friendly: Text, launcher: Text, file: Text, flags: u32, command: Text }
    #[repr(C)]
    struct Profile { version: u32, name: Text, gpus: u32, predefined: u32, applications: u32, settings: u32 }
    #[repr(C)]
    struct Architecture { version: u32, architecture: u32, implementation: u32, revision: u32 }
    const _: () = assert!(size_of::<Application>() == 20492 && size_of::<Profile>() == 4116 && size_of::<Architecture>() == 16);

    type FindFn = unsafe extern "C" fn(Handle, *const u16, *mut Handle, *mut Application) -> i32;
    type NamedFn = unsafe extern "C" fn(Handle, *const u16, *mut Handle) -> i32;
    type InfoFn = unsafe extern "C" fn(Handle, Handle, *mut Profile) -> i32;
    type DeleteFn = unsafe extern "C" fn(Handle, Handle, u32) -> i32;

    // The fields are dropped in this order: session, driver, library, and the turn last.
    pub(super) struct Driver {
        session: Session,
        _initialized: Initialized,
        _module: Module,
        _turn: MutexGuard<'static, ()>,
        load: SessionFn,
        save: SessionFn,
        read: GetFn,
        write: SettingFn,
        delete: DeleteFn,
        find: FindFn,
        named: NamedFn,
        info: InfoFn,
        preset: u32,
    }

    impl Driver {
        /// None without an NVIDIA driver, a card with DLSS, or a driver that knows both settings.
        pub(super) fn open() -> Option<Self> {
            let turn = ACCESS.lock().ok()?;
            let name: Vec<_> = "nvapi64.dll\0".encode_utf16().collect();
            let library = unsafe { LoadLibraryExW(name.as_ptr(), null_mut(), LOAD_LIBRARY_SEARCH_SYSTEM32) };
            if library.is_null() { return None; }
            let module = Module(library);
            unsafe {
                let exported = GetProcAddress(module.0, c"nvapi_QueryInterface".as_ptr().cast())?;
                let query: unsafe extern "C" fn(u32) -> Handle = std::mem::transmute(exported);
                macro_rules! api {
                    ($id:expr, $ty:ty) => {{
                        let address = query($id);
                        if address.is_null() { return None; }
                        std::mem::transmute::<Handle, $ty>(address)
                    }};
                }
                let init = api!(0x0150e828, unsafe extern "C" fn() -> i32);
                let unload = api!(0xd22bdd7e, unsafe extern "C" fn() -> i32);
                let enum_gpus = api!(0xe5ac921f, unsafe extern "C" fn(*mut Handle, *mut u32) -> i32);
                let architecture = api!(0xd8265d24, unsafe extern "C" fn(Handle, *mut Architecture) -> i32);
                let create = api!(0x0694d52e, unsafe extern "C" fn(*mut Handle) -> i32);
                let destroy = api!(0xdad9cff8, SessionFn);
                let load = api!(0x375dbd6b, SessionFn);
                let save = api!(0xfcbc7e14, SessionFn);
                let read = api!(0x73bf8338, GetFn);
                let write = api!(0x577dd202, SettingFn);
                let delete = api!(0xe4a26362, DeleteFn);
                let find = api!(0xeee566b2, FindFn);
                let named = api!(0x7e4a9a0b, NamedFn);
                let info = api!(0x61cd6fd6, InfoFn);
                let values = api!(0x2ec39f90, ValuesFn);

                if init() != 0 { return None; }
                let initialized = Initialized(unload);
                let mut gpus = [null_mut(); 64];
                let mut count = 0;
                if enum_gpus(gpus.as_mut_ptr(), &mut count) != 0 { return None; }
                // With two cards the newest one is taken: it is the one a game is meant to use.
                let (_, preset) = gpus.iter().take(count as usize).filter_map(|gpu| {
                    let mut card = Architecture { version: size_of::<Architecture>() as u32 | (2 << 16), architecture: 0, implementation: 0, revision: 0 };
                    if architecture(*gpu, &mut card) != 0 { return None; }
                    Some((card.architecture, preset_for(card.architecture, card.implementation)?))
                }).max_by_key(|(architecture, _)| *architecture)?;
                let offers = |id: u32, wanted: u32| {
                    let mut buffer = values_buffer();
                    let mut count = 100;
                    values(id, &mut count, &mut *buffer) == 0 && buffer.kind == 0
                        && buffer.values.iter().take(count.min(buffer.count) as usize).any(|value| value.0[0] == wanted)
                };
                if !offers(OVERRIDE, 1) || !offers(PRESET, preset) { return None; }

                let mut session = null_mut();
                if create(&mut session) != 0 || session.is_null() { return None; }
                let session = Session(session, destroy);
                if load(session.0) != 0 { return None; }
                Some(Self { session, _initialized: initialized, _module: module, _turn: turn, load, save, read, write, delete, find, named, info, preset })
            }
        }

        fn profile_of(&self, program: &Path) -> Option<(Handle, String)> {
            let mut path: Text = [0; 2048];
            // NVIDIA asks for the full path with forward slashes.
            let text: Vec<u16> = program.to_string_lossy().replace('\\', "/").encode_utf16().collect();
            path.get_mut(..text.len()).filter(|_| text.len() < 2048)?.copy_from_slice(&text);
            let mut application: Box<Application> = Box::new(unsafe { std::mem::zeroed() });
            application.version = size_of::<Application>() as u32 | (4 << 16);
            let mut handle = null_mut();
            if unsafe { (self.find)(self.session.0, path.as_ptr(), &mut handle, &mut *application) } != 0 || handle.is_null() { return None; }
            let mut profile: Box<Profile> = Box::new(unsafe { std::mem::zeroed() });
            profile.version = size_of::<Profile>() as u32 | (1 << 16);
            if unsafe { (self.info)(self.session.0, handle, &mut *profile) } != 0 { return None; }
            let end = profile.name.iter().position(|unit| *unit == 0).unwrap_or(profile.name.len());
            Some((handle, String::from_utf16(&profile.name[..end]).ok()?)).filter(|(_, name)| !name.is_empty())
        }

        fn profile(&self, programs: &[(PathBuf, bool)]) -> Option<(Handle, String)> {
            let found: Vec<_> = programs.iter().filter_map(|(path, known)| Some((self.profile_of(path)?, *known))).collect();
            let names: Vec<_> = found.iter().map(|((_, name), known)| (name.clone(), *known)).collect();
            let chosen = choose(&names)?;
            found.iter().map(|(profile, _)| profile).find(|(_, name)| name == chosen).cloned()
        }

        fn setting(&self, profile: Handle, id: u32) -> Result<Option<DrsSetting>, &'static str> {
            let mut setting = blank_setting(id);
            match unsafe { (self.read)(self.session.0, profile, id, &mut setting) } {
                0 if setting.kind == 0 => Ok(Some(setting)),
                SETTING_NOT_FOUND => Ok(None),
                _ => Err(REJECTED),
            }
        }

        fn is_on(&self, profile: Handle) -> Result<bool, &'static str> {
            Ok(self.setting(profile, OVERRIDE)?.is_some_and(|setting| setting.current.0[0] == 1))
        }

        /// The value someone gave this profile, not the driver's own nor one of the global profile.
        fn own(&self, profile: Handle, id: u32) -> Result<Option<u32>, &'static str> {
            Ok(self.setting(profile, id)?.filter(|setting| setting.location == 0 && setting.current_predefined == 0)
                .map(|setting| setting.current.0[0]))
        }

        fn put(&self, profile: Handle, id: u32, value: Option<u32>) -> Result<(), &'static str> {
            let status = unsafe {
                match value {
                    Some(value) => {
                        let mut setting = blank_setting(id);
                        setting.current.0[0] = value;
                        (self.write)(self.session.0, profile, &mut setting)
                    }
                    None => (self.delete)(self.session.0, profile, id),
                }
            };
            if status == 0 || (value.is_none() && status == SETTING_NOT_FOUND) { Ok(()) } else { Err(REJECTED) }
        }

        fn save(&self) -> Result<(), &'static str> {
            if unsafe { (self.save)(self.session.0) } == 0 { Ok(()) } else { Err(REJECTED) }
        }

        /// Puts back all it can and leaves the rest in the journal.
        pub(super) fn undo(&self, journal: &mut Journal) -> Result<(), &'static str> {
            let one = |name: &str, before: &Before| -> Result<(), &'static str> {
                let mut text: Text = [0; 2048];
                let units: Vec<u16> = name.encode_utf16().collect();
                text.get_mut(..units.len()).filter(|_| units.len() < 2048).ok_or(REJECTED)?.copy_from_slice(&units);
                let mut profile = null_mut();
                if before.off && unsafe { (self.named)(self.session.0, text.as_ptr(), &mut profile) } == 0 && !profile.is_null() {
                    if self.own(profile, OVERRIDE)? != Some(1) { self.put(profile, OVERRIDE, before.over)?; }
                    return Ok(());
                }
                if unsafe { (self.named)(self.session.0, text.as_ptr(), &mut profile) } != 0 || profile.is_null() { return Err(REJECTED); }
                // Another model since: the person made this profile theirs.
                if self.own(profile, PRESET)?.is_some_and(|model| model != RECOMMENDED && model != MODEL_K) { return Ok(()); }
                if self.own(profile, OVERRIDE)? == Some(1) { self.put(profile, OVERRIDE, before.over)?; }
                if matches!(self.own(profile, PRESET)?, Some(RECOMMENDED | MODEL_K)) { self.put(profile, PRESET, before.preset)?; }
                Ok(())
            };
            journal.retain(|name, before| one(name, before).is_err());
            self.save()
        }

        pub(super) fn status(&self, programs: &[(PathBuf, bool)]) -> Option<bool> {
            self.is_on(self.profile(programs)?.0).ok()
        }

        pub(super) fn set(&self, programs: &[(PathBuf, bool)], file: &Path, on: bool) -> Result<bool, &'static str> {
            let (profile, name) = self.profile(programs).ok_or(REJECTED)?;
            if self.is_on(profile)? == on { return Ok(on); }
            let mut journal = read_journal(file)?;
            let entry = journal.get(&name).copied();
            let undone = |journal: &mut Journal, error: &'static str| {
                match entry { Some(before) => { journal.insert(name.clone(), before); } None => { journal.remove(&name); } }
                let _ = save_journal(file, journal);
                error
            };
            // Whether the journal still has something to say about this profile afterwards.
            let mut keep = true;
            if on {
                if let Some(before) = entry.filter(|before| before.off) {
                    self.put(profile, OVERRIDE, before.over)?;
                    keep = !self.is_on(profile)?;
                }
                if !keep {
                    self.save()?;
                } else {
                    // An entry already there is the older truth (the NVIDIA app can take the override away by itself), except
                    // for what the person chose since.
                    let (over, preset) = (self.own(profile, OVERRIDE)?, self.own(profile, PRESET)?);
                    let before = match entry.filter(|before| !before.off) {
                        None => Before { over, preset, off: false },
                        Some(old) => Before { over: over.or(old.over), off: false,
                            preset: match preset { None | Some(RECOMMENDED | MODEL_K) => old.preset, chosen => chosen } },
                    };
                    journal.insert(name.clone(), before);
                    save_journal(file, &journal)?;
                    self.put(profile, OVERRIDE, Some(1)).and_then(|()| self.put(profile, PRESET, Some(self.preset)))
                        .and_then(|()| self.save()).map_err(|error| undone(&mut journal, error))?;
                }
            } else {
                // Without an entry of Aster's the override is the person's: only the switch is touched, never the model they chose.
                let theirs = self.own(profile, PRESET)?.is_some_and(|model| model != RECOMMENDED && model != MODEL_K);
                let aster = entry.filter(|before| !before.off && !theirs);
                let mut before = match aster {
                    Some(before) => before,
                    None => Before { over: self.own(profile, OVERRIDE)?, preset: self.own(profile, PRESET)?, off: false },
                };
                self.put(profile, OVERRIDE, aster.and_then(|before| before.over))?;
                if aster.is_some() && matches!(self.own(profile, PRESET)?, Some(RECOMMENDED | MODEL_K)) { self.put(profile, PRESET, before.preset)?; }
                // Off is off, also where the driver's own profile or the one of all games turns it on.
                let elsewhere = self.is_on(profile)?;
                if elsewhere { self.put(profile, OVERRIDE, Some(0))?; }
                keep = aster.is_none() || elsewhere;
                if keep {
                    before.off = true;
                    journal.insert(name.clone(), before);
                    save_journal(file, &journal)?;
                }
                self.save().map_err(|error| undone(&mut journal, error))?;
            }
            // Read again from the driver's file: only what it kept counts.
            if unsafe { (self.load)(self.session.0) } != 0 { return Err(REJECTED); }
            let kept = self.is_on(self.profile(programs).ok_or(REJECTED)?.0)?;
            if kept != on { return Err(REJECTED); }
            if !keep && journal.remove(&name).is_some() && save_journal(file, &journal).is_err() {
                crate::log::warn("dlss: the driver's former values could not be forgotten");
            }
            crate::log::info(if on { "dlss: newest version asked of the NVIDIA driver for a game" }
                else if keep { "dlss: the override of a game's NVIDIA profile is off" } else { "dlss: a game's NVIDIA profile is as it was" });
            Ok(kept)
        }
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn a_game_with_two_profiles_takes_the_one_its_store_names_or_none() {
        let row = |name: &str, known| (name.to_owned(), known);
        assert_eq!(choose(&[]), None);
        assert_eq!(choose(&[row("Game", false), row("Game", false)]), Some("Game"));
        assert_eq!(choose(&[row("Tool", false), row("Game", true)]), Some("Game"));
        assert_eq!(choose(&[row("Tool", false), row("Game", false)]), None);
        assert_eq!(choose(&[row("One", true), row("Two", true)]), None);
    }

    #[test]
    fn only_cards_with_dlss_have_a_model_and_the_older_ones_keep_k() {
        assert_eq!(preset_for(0x130, 4), None); // GTX 10
        assert_eq!(preset_for(0x160, 8), None); // GTX 1660
        assert_eq!(preset_for(0x160, 7), None); // GTX 1650
        assert_eq!(preset_for(0x160, 4), Some(MODEL_K)); // RTX 2080
        assert_eq!(preset_for(0x170, 4), Some(MODEL_K)); // RTX 30
        assert_eq!(preset_for(0x190, 4), Some(RECOMMENDED)); // RTX 40
        assert_eq!(preset_for(0x1B0, 3), Some(RECOMMENDED)); // RTX 50
    }

    #[test]
    fn programs_are_listed_only_beside_a_dlss_library_and_a_damaged_journal_is_not_empty() {
        let root = std::env::temp_dir().join(format!("aster-dlss-test-{}-{}", std::process::id(), crate::model::now()));
        let deep = root.join("Engine/Plugins/DLSS/Binaries/ThirdParty/Win64");
        std::fs::create_dir_all(&deep).unwrap();
        std::fs::write(root.join("Game.exe"), b"").unwrap();
        std::fs::write(root.join("UnityCrashHandler64.exe"), b"").unwrap();
        assert!(programs(&root).is_empty());
        std::fs::write(deep.join("nvngx_dlss.dll"), b"").unwrap();
        assert_eq!(programs(&root), vec![root.join("Game.exe")]);

        let file = root.join("nvidia-dlss.json");
        assert_eq!(read_journal(&file), Ok(Journal::new()));
        let journal = Journal::from([("Game".to_owned(), Before { over: None, preset: Some(10), off: false }),
            ("Their own".to_owned(), Before { over: Some(1), preset: Some(13), off: true })]);
        save_journal(&file, &journal).unwrap();
        // The file of 1.3.0 says nothing about `off`: every entry in it is Aster's.
        assert_eq!(serde_json::from_str::<Journal>(r#"{"Game":{"over":null,"preset":10}}"#).unwrap()["Game"], journal["Game"]);
        assert_eq!(read_journal(&file), Ok(journal));
        std::fs::write(&file, b"{").unwrap();
        assert!(read_journal(&file).is_err());
        std::fs::remove_dir_all(&root).unwrap();
    }
}
