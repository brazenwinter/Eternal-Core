//! Core 3.1.0 (Mark III plan, "Your CRKD Gibson guitar"; boards M31Guitar and M31GuitarParts, signed off 23 Dec): his ninth
//! controller, the Xbox model of CRKD's Gibson Les Paul (Black Tribal Encore Edition).
//!
//! - Guitar Hero II (PS2, in PCSX2) plays the guitar itself. PCSX2 has a guitar of its own for a controller port
//!   (`Type = Guitar`, pcsx2/SIO/Pad/PadGuitar.cpp: Strum Up/Down, Select, Start, five frets, Whammy as a half axis, Tilt as
//!   a button, `Deadzone` and `AxisScale` for the whammy). Core writes one input profile of its own (`Core Guitar.ini` in
//!   PCSX2's inputprofiles folder) with port 1 as that guitar, read through SDL, and names it in Guitar Hero II's own game
//!   settings file only (`[EmuCore] InputProfileName`, gamesettings/<serial>_<CRC>.ini, the way PCSX2 keys per-game files),
//!   for every region's serial. No other game's file is touched, and an input profile he picked for the game himself stays.
//! - Core Control leaves the guitar alone in Guitar Hero II, Clone Hero and YARG (no virtual pad in its place, never hidden),
//!   and in every other game it never becomes a player (control/mod.rs).
//! - In Core's menus the guitar's buttons arrive as the Xbox buttons they are (green A, red B, yellow Y, blue X, orange LB,
//!   strum up and down); the whammy and tilt are left out (guide.rs, 3.0.0).
//! - What Windows calls it (cable, its own receiver, Bluetooth) goes in the log with `[core:guitar]`, and where its whammy
//!   rests, read once when it connects. On dial 9 it types keys like a keyboard: Core says to turn the dial back to 1.

use std::path::{Path, PathBuf};
use std::sync::atomic::{AtomicBool, Ordering};
use std::sync::Mutex;
use std::time::{Duration, Instant};

use crate::emulators::emulator_ini::{clear_windows, optional_windows_value, set_or_add_windows};

/// The input profile Core writes into PCSX2's inputprofiles folder, named in Guitar Hero II's game settings.
pub const PROFILE: &str = "Core Guitar";
const ERROR: &str = "Couldn't set up the guitar for Guitar Hero II";

/// Guitar Hero II in PCSX2's game list (GameIndex.yaml): NTSC-U and PAL, and each region's demo disc. It came out in no
/// other region on PS2.
pub const GH2_SERIALS: [&str; 4] = ["SLUS-21447", "SLES-54442", "SLUS-29198", "SLED-54509"];

pub fn is_gh2_serial(serial: &str) -> bool { GH2_SERIALS.iter().any(|known| known.eq_ignore_ascii_case(serial.trim())) }

/// A title without its region or version tags, lower case, single spaces: "Guitar Hero II (USA) [Demo]" → "guitar hero ii".
fn plain_title(name: &str) -> String {
    let mut out = String::with_capacity(name.len());
    let mut depth = 0u32;
    for c in name.chars() {
        match c {
            '(' | '[' => depth += 1,
            ')' | ']' => depth = depth.saturating_sub(1),
            _ if depth == 0 => out.extend(c.to_lowercase()),
            _ => {}
        }
    }
    out.replace(['™', '®', ':', '-', '_'], " ").split_whitespace().collect::<Vec<_>>().join(" ")
}

/// Guitar Hero II by its name (not Encore, not III).
pub fn is_gh2_title(name: &str) -> bool { matches!(plain_title(name).as_str(), "guitar hero ii" | "guitar hero 2") }

/// The games that read the guitar themselves.
#[derive(Clone, Copy, Debug, PartialEq, Eq)]
pub enum GuitarGame { GuitarHero2, CloneHero, Yarg }

impl GuitarGame {
    pub fn label(self) -> &'static str {
        match self { Self::GuitarHero2 => "Guitar Hero II", Self::CloneHero => "Clone Hero", Self::Yarg => "YARG" }
    }
    /// Why Core Control leaves the guitar to the game (the game page's Controller tile says it).
    pub fn reason(self) -> &'static str {
        match self {
            Self::GuitarHero2 => "Guitar Hero II plays your guitar itself",
            Self::CloneHero => "Clone Hero reads your guitar itself",
            Self::Yarg => "YARG reads your guitar itself",
        }
    }
}

/// Which guitar game this is, from its name and its console (None for a PC game).
pub fn guitar_game(name: &str, platform: Option<&str>) -> Option<GuitarGame> {
    let ps2 = platform.is_some_and(|platform| {
        let platform = platform.to_ascii_lowercase();
        platform == "ps2" || platform.contains("playstation 2") || platform.contains("playstation2")
    });
    if ps2 { return is_gh2_title(name).then_some(GuitarGame::GuitarHero2); }
    if platform.is_some_and(|platform| !platform.trim().is_empty()) { return None; }
    let title = plain_title(name);
    if title == "clone hero" || title.starts_with("clone hero ") { return Some(GuitarGame::CloneHero); }
    if title == "yarg" || title.starts_with("yarg ") || title.contains("yet another rhythm game") { return Some(GuitarGame::Yarg); }
    None
}

// ——— Which guitars are connected ———

/// A guitar Core's controller reader has open.
#[derive(Clone, Debug, PartialEq)]
pub struct Connected { pub vendor: u16, pub product: u16, pub name: String, pub guid: Option<[u8; 16]>, pub sdl_player: Option<u32> }

/// The USB ids in an SDL GUID (vendor at bytes 4-5, product at 8-9).
fn guid_ids(guid: &[u8; 16]) -> (u16, u16) { (u16::from_le_bytes([guid[4], guid[5]]), u16::from_le_bytes([guid[8], guid[9]])) }

/// Every pad Core's reader has open, in its order, and whether each is a guitar: (guitar, SDL player number).
fn pads_now() -> Vec<(bool, Option<u32>, Connected)> {
    crate::guide::connected_pads().into_iter().map(|pad| {
        let (vendor, product) = pad.guid.as_ref().map(guid_ids).unwrap_or((0, 0));
        let name = pad.sdl_name.clone().unwrap_or_default();
        let guitar = crate::eternal::pads::is_guitar(vendor, product, &name);
        (guitar, pad.sdl_player, Connected { vendor, product, name, guid: pad.guid, sdl_player: pad.sdl_player })
    }).collect()
}

pub fn connected() -> Vec<Connected> { pads_now().into_iter().filter(|(guitar, ..)| *guitar).map(|(.., pad)| pad).collect() }
pub fn any_connected() -> bool { pads_now().iter().any(|(guitar, ..)| *guitar) }

/// The numbers PCSX2 names the pads by ("SDL-0", "SDL-1"…): SDL's player number for each pad where it gives one and no
/// other pad has it, else the lowest number still free, in the reader's order. Pure.
pub fn sdl_numbers(players: &[Option<u32>]) -> Vec<u32> {
    let mut taken: Vec<u32> = Vec::new();
    let mut out = vec![u32::MAX; players.len()];
    for (index, player) in players.iter().enumerate() {
        if let Some(player) = player.filter(|player| *player < 16 && !taken.contains(player)
            && players.iter().filter(|other| **other == Some(*player)).count() == 1) {
            out[index] = player;
            taken.push(player);
        }
    }
    for slot in out.iter_mut().filter(|slot| **slot == u32::MAX) {
        let free = (0..).find(|n| !taken.contains(n)).unwrap_or(0);
        *slot = free;
        taken.push(free);
    }
    out
}

// ——— Where the whammy rests ———

/// How long after a guitar first shows up its whammy is read as resting (its first reports can be zeros).
const SETTLE: Duration = Duration::from_millis(600);
/// A guitar unseen this long has gone; the next sighting is a new connection, so its rest is read again.
const GONE: Duration = Duration::from_secs(2);

struct Seen { guid: [u8; 16], since: Instant, last: Instant, rest: Option<i16> }
static SEEN: Mutex<Vec<Seen>> = Mutex::new(Vec::new());

/// guide.rs's call for each guitar it reads, every time round: the whammy (SDL's right stick X) and the buttons. The first
/// reading with nothing pressed, once the guitar has settled, is where its whammy rests.
pub fn observe(guid: Option<[u8; 16]>, whammy: i16, buttons: u64) {
    let Some(guid) = guid else { return };
    let Ok(mut seen) = SEEN.lock() else { return };
    let now = Instant::now();
    if let Some(entry) = seen.iter_mut().find(|entry| entry.guid == guid) {
        if now.duration_since(entry.last) >= GONE { entry.since = now; entry.rest = None; }
        entry.last = now;
        if entry.rest.is_none() && buttons == 0 && now.duration_since(entry.since) >= SETTLE {
            entry.rest = Some(whammy);
            crate::log::info(&format!("[core:guitar] whammy rests at {whammy} ({}); Guitar Hero II reads it as {}", rest_words(whammy), whammy_binding(Some(whammy))));
        }
        return;
    }
    if seen.len() >= 8 { seen.remove(0); }
    seen.push(Seen { guid, since: now, last: now, rest: None });
}

/// Where a guitar's whammy rests, once read.
pub fn rest_of(guid: Option<[u8; 16]>) -> Option<i16> {
    let guid = guid?;
    SEEN.lock().ok()?.iter().find(|entry| entry.guid == guid).and_then(|entry| entry.rest)
}

fn rest_words(rest: i16) -> &'static str {
    if rest <= -16384 { "full left, as Microsoft's guitar table has it" } else if rest >= 16384 { "full right" } else { "in the middle" }
}

/// How PCSX2 reads the whammy, from where it rests. Resting full left (Microsoft's guitar table), the whole travel is the
/// bend ("FullRightX", -1..1 read as 0..1); resting in the middle, only the half it moves into ("+RightX"); resting full
/// right, the other half ("-RightX"). Not read yet: Microsoft's table.
pub fn whammy_binding(rest: Option<i16>) -> &'static str {
    match rest {
        Some(rest) if rest >= 16384 => "-RightX",
        Some(rest) if rest > -16384 => "+RightX",
        _ => "FullRightX",
    }
}

// ——— His choices (Core Control › the guitar's page) ———

/// The whammy and tilt as he set them. Percent on the page; fractions here, as PCSX2 keeps them.
#[derive(Clone, Copy, Debug, PartialEq)]
pub struct Tune { pub whammy: bool, pub deadzone: f32, pub sensitivity: f32, pub tilt: bool }

impl Default for Tune { fn default() -> Self { Self { whammy: true, deadzone: 0.05, sensitivity: 1.0, tilt: true } } }

/// Core's settings `eternal.guitar`: `{ gh2: {…}, all: {…} }` ("Changes apply to" on the page: Guitar Hero II only, or every
/// guitar game). Guitar Hero II takes its own, else every guitar game's, else the board's defaults (5%, 100%). Pure.
pub fn tune_from(value: Option<&serde_json::Value>) -> Tune {
    let chosen = value.and_then(|value| value.get("gh2").filter(|own| own.is_object()).or_else(|| value.get("all")));
    let mut tune = Tune::default();
    let Some(chosen) = chosen else { return tune };
    if let Some(whammy) = chosen.get("whammy").and_then(|v| v.as_str()) { tune.whammy = whammy != "none"; }
    if let Some(tilt) = chosen.get("tilt").and_then(|v| v.as_str()) { tune.tilt = tilt != "none"; }
    if let Some(dead) = chosen.get("deadzone").and_then(|v| v.as_f64()).filter(|v| v.is_finite()) { tune.deadzone = (dead.clamp(0.0, 50.0) / 100.0) as f32; }
    if let Some(scale) = chosen.get("sensitivity").and_then(|v| v.as_f64()).filter(|v| v.is_finite()) { tune.sensitivity = (scale.clamp(1.0, 200.0) / 100.0) as f32; }
    tune
}

/// His guitar choices from Core's settings, copied out so the settings lock isn't held while the disc is read.
pub fn settings_of(settings: &crate::store::Settings) -> Option<serde_json::Value> {
    settings.aster.as_ref().and_then(|aster| aster.get("eternal")).and_then(|eternal| eternal.get("guitar")).cloned()
}

// ——— PCSX2 ———

/// A DualShock 2 on port 2 for a second controller (the same buttons PCSX2's automatic mapping gives, as pcsx2_video.rs).
const PAD2: [(&str, &str); 26] = [
    ("Up", "DPadUp"), ("Right", "DPadRight"), ("Down", "DPadDown"), ("Left", "DPadLeft"),
    ("Triangle", "FaceNorth"), ("Circle", "FaceEast"), ("Cross", "FaceSouth"), ("Square", "FaceWest"), ("Select", "Back"), ("Start", "Start"),
    ("L1", "LeftShoulder"), ("L2", "+LeftTrigger"), ("R1", "RightShoulder"), ("R2", "+RightTrigger"),
    ("L3", "LeftStick"), ("R3", "RightStick"),
    ("LUp", "-LeftY"), ("LRight", "+LeftX"), ("LDown", "+LeftY"), ("LLeft", "-LeftX"),
    ("RUp", "-RightY"), ("RRight", "+RightX"), ("RDown", "+RightY"), ("RLeft", "-RightX"),
    ("LargeMotor", "LargeMotor"), ("SmallMotor", "SmallMotor"),
];

/// Core's input profile for Guitar Hero II: port 1 is PCSX2's guitar on the guitar (`SDL-<guitar>`), port 2 a DualShock 2
/// on the next controller (or nothing). Frets and strum as an Xbox guitar sends them (Microsoft's guitar table: green A,
/// red B, yellow Y, blue X, orange LB, strum on the D-pad), Star Power on the Back button and on tilt (the right stick's
/// Y, up), the whammy as `whammy` says. Pure.
pub fn profile_text(guitar: u32, partner: Option<u32>, whammy: &str, tune: Tune) -> String {
    let device = format!("SDL-{guitar}");
    let mut lines: Vec<String> = vec![
        "[InputSources]".into(), "SDL = true".into(), "XInput = false".into(), String::new(),
        "[Pad]".into(), "MultitapPort1 = false".into(), "MultitapPort2 = false".into(), String::new(),
        "[Pad1]".into(), "Type = Guitar".into(),
    ];
    for (action, input) in [("Up", "DPadUp"), ("Down", "DPadDown"), ("Select", "Back"), ("Start", "Start"), ("Green", "FaceSouth"),
        ("Red", "FaceEast"), ("Yellow", "FaceNorth"), ("Blue", "FaceWest"), ("Orange", "LeftShoulder")] {
        lines.push(format!("{action} = {device}/{input}"));
    }
    if tune.whammy { lines.push(format!("Whammy = {device}/{whammy}")); }
    if tune.tilt { lines.push(format!("Tilt = {device}/-RightY")); }
    lines.push(format!("Deadzone = {:.2}", tune.deadzone));
    lines.push(format!("AxisScale = {:.2}", tune.sensitivity));
    lines.push(String::new());
    lines.push("[Pad2]".into());
    match partner {
        Some(partner) => {
            lines.push("Type = DualShock2".into());
            for (action, input) in PAD2 { lines.push(format!("{action} = SDL-{partner}/{input}")); }
        }
        None => lines.push("Type = None".into()),
    }
    let mut text = lines.join("\r\n");
    text.push_str("\r\n");
    text
}

/// What Guitar Hero II's game settings file needs: nothing, a new text, or his own input profile (left alone).
#[derive(Debug, PartialEq)]
pub enum GameFile { Same, Write(String), Theirs(String) }

/// Names Core's profile in the game's file (`want`), or takes Core's name out again (no guitar). A profile he chose for the
/// game himself is never replaced. None when the file can't be read safely (the key twice). Pure.
pub fn game_file(original: &str, want: bool) -> Option<GameFile> {
    let current = optional_windows_value(original, "EmuCore", "InputProfileName")?.map(str::trim).filter(|name| !name.is_empty());
    let mut next = original.to_owned();
    match (want, current) {
        (true, Some(name)) if name == PROFILE => Some(GameFile::Same),
        (true, Some(name)) => Some(GameFile::Theirs(name.to_owned())),
        (true, None) => { set_or_add_windows(&mut next, "EmuCore", "InputProfileName", PROFILE)?; Some(GameFile::Write(next)) }
        (false, Some(name)) if name == PROFILE => { clear_windows(&mut next, "EmuCore", "InputProfileName")?; Some(GameFile::Write(next)) }
        (false, _) => Some(GameFile::Same),
    }
}

/// A folder from PCSX2.ini's [Folders] (relative to its data folder), or its default; it may not exist yet. None for anything
/// odd (a link, or a way out of the folder).
fn folder(root: &Path, config: &str, key: &str, default: &str) -> Option<PathBuf> {
    let named = optional_windows_value(config, "Folders", key)?.map(str::trim).filter(|path| !path.is_empty()).unwrap_or(default);
    let path = root.join(named);
    let odd = path.components().any(|part| matches!(part, std::path::Component::ParentDir));
    (!odd && (!path.exists() || crate::emulators::rom_discovery::plain_path(&path))).then_some(path)
}

fn read(path: &Path) -> Result<Option<String>, &'static str> { crate::emulator_bios::read_firmware_config(path, ERROR) }

fn write(path: &Path, original: Option<&str>, next: &str) -> Result<bool, &'static str> {
    if let Some(parent) = path.parent() { std::fs::create_dir_all(parent).map_err(|_| ERROR)?; }
    crate::emulator_bios::write_emulator_config(path, original, next, ERROR)
}

/// The launch path's one call for a PCSX2 game (emulators.rs, after PCSX2's own launch settings): for Guitar Hero II only,
/// port 1 becomes PCSX2's guitar on the guitar when one is connected, and goes back to his controllers when none is.
/// Everything is logged with `[core:guitar]`; a failure never stops the game.
pub fn prepare_pcsx2(binary: &Path, rom: &Path, title: &str, guitar: Option<&serde_json::Value>) {
    let file_says = rom.file_stem().and_then(|stem| stem.to_str()).is_some_and(|stem| stem.to_ascii_lowercase().contains("guitar"));
    if !is_gh2_title(title) && !file_says { return; } // reading the disc is only worth it for what may be Guitar Hero II
    let Some(root) = crate::emulators::pcsx2_video::managed(binary) else { return };
    let Some((serial, crc)) = crate::rom_signatures::verified_pcsx2_identity(rom) else {
        crate::log::info("[core:guitar] this PS2 disc's serial couldn't be read, so PCSX2 keeps its own controllers");
        return;
    };
    if !is_gh2_serial(&serial) { return; }
    match apply(&root, &serial, crc, tune_from(guitar)) {
        Ok(line) => crate::log::info(&format!("[core:guitar] Guitar Hero II ({serial}): {line}")),
        Err(error) => crate::log::warn(&format!("[core:guitar] Guitar Hero II ({serial}): {error}; PCSX2 keeps its own controllers")),
    }
}

fn apply(root: &Path, serial: &str, crc: u32, tune: Tune) -> Result<String, &'static str> {
    let config = read(&root.join("inis/PCSX2.ini"))?.ok_or(ERROR)?;
    let games = folder(root, &config, "GameSettings", "gamesettings").ok_or(ERROR)?;
    let profiles = folder(root, &config, "InputProfiles", "inputprofiles").ok_or(ERROR)?;
    let own = games.join(format!("{serial}_{crc:08X}.ini"));
    let older = games.join(format!("{crc:08X}.ini"));
    let game = if !own.exists() && older.is_file() { older } else { own };
    let pads = pads_now();
    let numbers = sdl_numbers(&pads.iter().map(|(_, player, _)| *player).collect::<Vec<_>>());
    let guitar = pads.iter().position(|(guitar, ..)| *guitar);
    let original = read(&game)?;
    let Some(at) = guitar else {
        if let Some(GameFile::Write(next)) = game_file(original.as_deref().unwrap_or(""), false) {
            write(&game, original.as_deref(), &next)?;
        }
        return Ok("no guitar is connected, so it plays with your controller".into());
    };
    let pad = &pads[at].2;
    let partner = pads.iter().enumerate().find(|(index, (guitar, ..))| *index != at && !guitar).map(|(index, _)| numbers[index]);
    let rest = rest_of(pad.guid);
    let binding = whammy_binding(rest);
    let profile = profiles.join(format!("{PROFILE}.ini"));
    let before = read(&profile)?;
    write(&profile, before.as_deref(), &profile_text(numbers[at], partner, binding, tune))?;
    match game_file(original.as_deref().unwrap_or(""), true).ok_or(ERROR)? {
        GameFile::Theirs(name) => return Ok(format!("you picked the input profile \"{name}\" for this game, so Core leaves it")),
        GameFile::Write(next) => { write(&game, original.as_deref(), &next)?; }
        GameFile::Same => {}
    }
    Ok(format!("port 1 is PCSX2's guitar on {} {:04x}:{:04x} as SDL-{} (whammy {binding}{}, dead spot {:.0}%, sensitivity {:.0}%, tilt {}), port 2 {}",
        if pad.name.is_empty() { "the guitar" } else { pad.name.as_str() }, pad.vendor, pad.product, numbers[at],
        if rest.is_none() { " by Microsoft's table, its rest not read yet" } else { "" },
        tune.deadzone * 100.0, tune.sensitivity * 100.0, if tune.tilt { "Star Power" } else { "off" },
        partner.map(|n| format!("a DualShock 2 on SDL-{n}")).unwrap_or_else(|| "empty".into())))
}

// ——— What Windows calls it ———

/// How a pad is connected, from its device path: Bluetooth, a cable or receiver (USB), or through XInput.
pub fn connection_of(path: Option<&str>) -> &'static str {
    let Some(path) = path.map(str::to_ascii_lowercase) else { return "unknown" };
    if path.contains("bth") || path.contains("00001124-") || path.contains("00001812-") { "bluetooth" }
    else if path.starts_with("xinput") || path.contains("xinput#") { "xinput" }
    else if path.contains("usb") || path.contains("vid_") { "usb" }
    else { "unknown" }
}

/// The `[core:guitar]` line written when a guitar connects (guide.rs): the names Windows and SDL give it, its ids, SDL's
/// driver, its XInput slot and how it's connected. Cable and the small receiver both read as usb; the ids tell them apart.
pub fn connect_line(name: &str, sdl_name: Option<&str>, vendor: u16, product: u16, via: &str, xinput: Option<u32>, path: Option<&str>) -> String {
    format!("[core:guitar] connected: Windows calls it \"{}\", SDL \"{}\", {vendor:04x}:{product:04x} via={via} connection={}{}",
        name.trim(), sdl_name.unwrap_or("").trim(), connection_of(path), xinput.map(|slot| format!(" xinput={slot}")).unwrap_or_default())
}

// ——— Dial on 9: the guitar types keys ———

static KEYBOARD: AtomicBool = AtomicBool::new(false);

/// A keyboard's device path is CRKD's (its guitars type keys on dial 9).
pub fn keyboard_is_guitar(path: &str) -> bool {
    let path = path.to_ascii_uppercase();
    path.contains("VID_0351") || path.contains("VID_3651")
}

#[cfg(windows)]
fn keyboard_mode_now() -> bool {
    use windows_sys::Win32::UI::Input::{GetRawInputDeviceInfoW, GetRawInputDeviceList, RAWINPUTDEVICELIST, RIDI_DEVICENAME, RIM_TYPEKEYBOARD};
    let size = std::mem::size_of::<RAWINPUTDEVICELIST>() as u32;
    let mut count = 0u32;
    unsafe {
        if GetRawInputDeviceList(std::ptr::null_mut(), &mut count, size) == u32::MAX || count == 0 { return false; }
        let mut devices = vec![RAWINPUTDEVICELIST::default(); count as usize];
        let found = GetRawInputDeviceList(devices.as_mut_ptr(), &mut count, size);
        if found == u32::MAX { return false; }
        devices.iter().take(found as usize).filter(|device| device.dwType == RIM_TYPEKEYBOARD).any(|device| {
            let mut chars = 0u32;
            GetRawInputDeviceInfoW(device.hDevice, RIDI_DEVICENAME, std::ptr::null_mut(), &mut chars);
            if chars == 0 || chars > 1024 { return false; }
            let mut name = vec![0u16; chars as usize];
            if GetRawInputDeviceInfoW(device.hDevice, RIDI_DEVICENAME, name.as_mut_ptr().cast(), &mut chars) == u32::MAX { return false; }
            keyboard_is_guitar(&String::from_utf16_lossy(&name))
        })
    }
}
#[cfg(not(windows))]
fn keyboard_mode_now() -> bool { false }

/// Every few seconds (called once from Core Control's start): whether a CRKD guitar is typing keys. A change is logged and
/// told to the page (`core-guitar-keyboard`), which says to turn the dial back to 1.
pub fn init(app: &tauri::AppHandle) {
    use tauri::Emitter;
    let app = app.clone();
    std::thread::Builder::new().name("Core guitar".into()).spawn(move || loop {
        let now = keyboard_mode_now();
        if KEYBOARD.swap(now, Ordering::AcqRel) != now {
            if now { crate::log::info("[core:guitar] the guitar came in as a keyboard (its dial is on 9); Core asks for the dial on 1"); }
            else { crate::log::info("[core:guitar] the guitar no longer types keys"); }
            let _ = app.emit("core-guitar-keyboard", now);
        }
        std::thread::sleep(Duration::from_secs(4));
    }).ok();
}

/// What the guitar's page shows: whether it types keys, and each guitar connected with where its whammy rests.
#[derive(serde::Serialize)]
#[serde(rename_all = "camelCase")]
pub struct GuitarState { pub keyboard: bool, pub guitars: Vec<GuitarSeen> }

#[derive(serde::Serialize)]
#[serde(rename_all = "camelCase")]
pub struct GuitarSeen { pub name: String, pub vendor: u16, pub product: u16, pub rest: Option<i16> }

#[tauri::command]
pub async fn guitar_state() -> GuitarState {
    tauri::async_runtime::spawn_blocking(|| GuitarState {
        keyboard: KEYBOARD.load(Ordering::Acquire),
        guitars: connected().into_iter().map(|pad| GuitarSeen { rest: rest_of(pad.guid), name: pad.name, vendor: pad.vendor, product: pad.product }).collect(),
    }).await.unwrap_or(GuitarState { keyboard: false, guitars: Vec::new() })
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn guitar_hero_ii_only_by_serial_and_name() {
        for serial in ["SLUS-21447", "SLES-54442", "SLUS-29198", "SLED-54509", " slus-21447 "] { assert!(is_gh2_serial(serial), "{serial}"); }
        // Guitar Hero (the first), Encore, III and World Tour are other games.
        for serial in ["SLUS-21224", "SLUS-21672", "SLES-54962", "SLUS-21447-X", ""] { assert!(!is_gh2_serial(serial), "{serial}"); }
        for name in ["Guitar Hero II", "Guitar Hero II (USA)", "Guitar Hero II [Demo]", "guitar hero 2", "Guitar Hero™ II (Europe) (En,Fr,De)"] {
            assert!(is_gh2_title(name), "{name}");
        }
        for name in ["Guitar Hero", "Guitar Hero III - Legends of Rock", "Guitar Hero Encore: Rocks the 80s", "Guitar Hero II DLC Pack"] {
            assert!(!is_gh2_title(name), "{name}");
        }
    }

    #[test]
    fn which_games_read_the_guitar() {
        assert_eq!(guitar_game("Guitar Hero II (USA)", Some("ps2")), Some(GuitarGame::GuitarHero2));
        assert_eq!(guitar_game("Guitar Hero II", Some("PlayStation 2")), Some(GuitarGame::GuitarHero2));
        // On another console, or another PS2 game: not this rule.
        assert_eq!(guitar_game("Guitar Hero II", Some("xbox360")), None);
        assert_eq!(guitar_game("Guitar Hero III - Legends of Rock", Some("ps2")), None);
        assert_eq!(guitar_game("Clone Hero", None), Some(GuitarGame::CloneHero));
        assert_eq!(guitar_game("YARG", None), Some(GuitarGame::Yarg));
        assert_eq!(guitar_game("YARG (Yet Another Rhythm Game)", None), Some(GuitarGame::Yarg));
        assert_eq!(guitar_game("Halo Infinite", None), None);
        assert_eq!(guitar_game("Yargle's Quest", None), None);
        assert_eq!(GuitarGame::GuitarHero2.reason(), "Guitar Hero II plays your guitar itself");
    }

    #[test]
    fn pads_get_pcsx2_numbers() {
        assert_eq!(sdl_numbers(&[Some(0), Some(1)]), vec![0, 1]);
        // SDL's numbers where it gives them (an Xbox guitar on XInput slot 1), the rest filled from 0.
        assert_eq!(sdl_numbers(&[None, Some(1)]), vec![0, 1]);
        assert_eq!(sdl_numbers(&[Some(2), None, None]), vec![2, 0, 1]);
        // The same number twice can't both be right: both are filled in order.
        assert_eq!(sdl_numbers(&[Some(0), Some(0)]), vec![0, 1]);
        assert!(sdl_numbers(&[]).is_empty());
    }

    #[test]
    fn whammy_follows_where_it_rests() {
        assert_eq!(whammy_binding(None), "FullRightX");
        assert_eq!(whammy_binding(Some(-32768)), "FullRightX");
        assert_eq!(whammy_binding(Some(-200)), "+RightX");
        assert_eq!(whammy_binding(Some(32767)), "-RightX");
    }

    #[test]
    fn his_tune_for_guitar_hero_ii() {
        assert_eq!(tune_from(None), Tune { whammy: true, deadzone: 0.05, sensitivity: 1.0, tilt: true });
        let every = serde_json::json!({ "all": { "deadzone": 10, "sensitivity": 150, "tilt": "none" } });
        let tune = tune_from(Some(&every));
        assert!((tune.deadzone - 0.10).abs() < 1e-6 && (tune.sensitivity - 1.5).abs() < 1e-6 && !tune.tilt && tune.whammy);
        // Guitar Hero II's own wins over every guitar game's; values out of range are held in it.
        let own = serde_json::json!({ "all": { "deadzone": 10 }, "gh2": { "deadzone": 90, "sensitivity": 0, "whammy": "none" } });
        let tune = tune_from(Some(&own));
        assert!((tune.deadzone - 0.5).abs() < 1e-6 && (tune.sensitivity - 0.01).abs() < 1e-6 && !tune.whammy && tune.tilt);
    }

    #[test]
    fn the_profile_maps_every_part_of_the_guitar() {
        let text = profile_text(1, Some(0), "FullRightX", Tune::default());
        for line in ["[Pad1]\r\nType = Guitar", "Up = SDL-1/DPadUp", "Down = SDL-1/DPadDown", "Green = SDL-1/FaceSouth", "Red = SDL-1/FaceEast",
            "Yellow = SDL-1/FaceNorth", "Blue = SDL-1/FaceWest", "Orange = SDL-1/LeftShoulder", "Select = SDL-1/Back", "Start = SDL-1/Start",
            "Whammy = SDL-1/FullRightX", "Tilt = SDL-1/-RightY", "Deadzone = 0.05", "AxisScale = 1.00",
            "[Pad2]\r\nType = DualShock2", "Cross = SDL-0/FaceSouth", "SDL = true", "XInput = false"] {
            assert!(text.contains(line), "missing {line:?}");
        }
        // Whammy and tilt switched off on the page, and no second controller.
        let quiet = profile_text(0, None, "+RightX", Tune { whammy: false, tilt: false, ..Tune::default() });
        assert!(!quiet.contains("Whammy =") && !quiet.contains("Tilt =") && quiet.contains("[Pad2]\r\nType = None"));
        assert!(!quiet.contains("SDL-1"));
    }

    #[test]
    fn only_guitar_hero_ii_s_file_names_the_profile() {
        let fresh = "[EmuCore/GS]\r\nupscale_multiplier = 3\r\n";
        let Some(GameFile::Write(next)) = game_file(fresh, true) else { panic!("a fresh file gets the profile") };
        assert_eq!(optional_windows_value(&next, "EmuCore", "InputProfileName"), Some(Some(PROFILE)));
        assert!(next.contains("upscale_multiplier = 3"));
        assert_eq!(game_file(&next, true), Some(GameFile::Same));
        // No guitar: Core's name comes out again, his other settings stay.
        let Some(GameFile::Write(back)) = game_file(&next, false) else { panic!("Core's profile is taken out") };
        assert_eq!(optional_windows_value(&back, "EmuCore", "InputProfileName"), Some(None));
        assert!(back.contains("upscale_multiplier = 3"));
        // A profile he picked himself stays, with or without a guitar.
        let his = "[EmuCore]\r\nInputProfileName = Mine\r\n";
        assert_eq!(game_file(his, true), Some(GameFile::Theirs("Mine".into())));
        assert_eq!(game_file(his, false), Some(GameFile::Same));
        assert_eq!(game_file("", false), Some(GameFile::Same));
        // A file that names it twice isn't touched.
        assert_eq!(game_file("[EmuCore]\r\nInputProfileName = a\r\nInputProfileName = b\r\n", true), None);
    }

    #[test]
    fn what_windows_calls_it() {
        assert_eq!(connection_of(Some(r"\\?\HID#{00001124-0000-1000-8000-00805f9b34fb}_VID&00020351_PID&2000")), "bluetooth");
        assert_eq!(connection_of(Some(r"\\?\HID#VID_0351&PID_2000&IG_00#7&1")), "usb");
        assert_eq!(connection_of(Some("XInput#1")), "xinput");
        assert_eq!(connection_of(None), "unknown");
        let line = connect_line("Controller (Xbox One For Windows)", Some("CRKD Guitar"), 0x0351, 0x2000, "xinput", Some(1), Some("XInput#1"));
        assert_eq!(line, "[core:guitar] connected: Windows calls it \"Controller (Xbox One For Windows)\", SDL \"CRKD Guitar\", 0351:2000 via=xinput connection=xinput xinput=1");
        assert!(keyboard_is_guitar(r"\\?\HID#VID_0351&PID_2001&MI_01#8&2"));
        assert!(!keyboard_is_guitar(r"\\?\HID#VID_046D&PID_C52B&MI_00#7&1"));
    }
}
