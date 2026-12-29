//! Core 3.1.0, the picture slice of the emulation build (Vonn's emulation review, items 7, 19 and 21; Core Mark III plan,
//! signed off 23 Dec 2026). They share one page (Emulation graphics) and one set of launch settings, so they live here
//! together, and emulators.rs reaches them through a few small calls in its launch path.
//!
//! - Item 7, pictures made for his 4K TV. "Made for this TV" picks the render scale per console with Joey's rule: the
//!   smallest whole-number scale that fills the screen, where this PC can hold it (the console's weight against the
//!   graphics card's tier). "Console look" gives tube-era consoles a CRT (Sony Megatron's HDR CRT when Windows has HDR on,
//!   CRT-Easymode otherwise) and Game Boy, Color and Advance their own screen, all from the shaders RetroArch ships.
//! - Item 19, less delay in older games: RetroArch's run-ahead (one frame, second instance), one switch per console, for
//!   SNES and older only. On by default for NES, SNES, Genesis/Mega Drive, Master System, Game Boy and Color, when the
//!   core can run ahead (it has to save and load its state every frame); logged either way.
//! - Item 21, black frame insertion: off by default everywhere. RetroArch's own and DuckStation's shipped effect; PS2 and
//!   PS3 only as a trial, through the BFI Presenter add-on when it is already installed (Core never downloads it). Core
//!   enforces the review's "What Core should prevent" table itself (`black_frames`), because RetroArch checks it only in
//!   its own menu: 120 Hz for the game (switched for it and back after), VRR and frame delay off for it, never with
//!   Lossless Scaling's frame generation, never for a 50 Hz game, never while the PC streams, and with hardcore on, his
//!   pick for that game.
//!
//! Everything is for one launch only: RetroArch gets it in the appended config, DuckStation in a journaled change that is
//! put back when the game closes (or at the next launch after a crash), the add-on in an ini Core writes beside the
//! emulator and takes away again, and the TV goes back to its own mode. His choices live in Core's settings under
//! `aster.eternal.picture` (src/eternal/emulation/picture.tsx writes them).
use serde::{Deserialize, Serialize};
use std::collections::HashMap;
use std::path::{Path, PathBuf};

use crate::emulators::VideoCleanup;

// ——— His choices (aster.eternal.picture) ———

/// One scope's choices. `None` follows the wider scope: a game over its emulator profile over all consoles.
#[derive(Deserialize, Default, Clone, Copy, Debug, PartialEq)]
#[serde(rename_all = "camelCase", default)]
pub struct Choice {
    pub tuned: Option<bool>,
    pub look: Option<bool>,
    /// All consoles and one game only (the plan's row); a profile's value is ignored.
    pub black_frames: Option<bool>,
}

#[derive(Deserialize, Clone, Copy, Debug, PartialEq, Eq, Serialize)]
#[serde(rename_all = "camelCase")]
pub enum Pick { BlackFrames, Hardcore }

#[derive(Deserialize, Default, Clone, Debug)]
#[serde(rename_all = "camelCase", default)]
pub struct PictureSettings {
    pub all: Choice,
    pub profiles: HashMap<String, Choice>,
    pub games: HashMap<String, Choice>,
    /// Core 3.1.0 (board M31Graphics): one console's own picture, between the game's and the emulator profile's.
    pub consoles: HashMap<String, Choice>,
    /// Run-ahead, one switch per console (console id → on).
    pub run_ahead: HashMap<String, bool>,
    /// The PS2 and PS3 black frames rows for all their games ("ps2", "ps3"): trials, off unless switched on.
    pub trial: HashMap<String, bool>,
    /// With hardcore on in a RetroArch game, which one he wants (game id → pick).
    pub hardcore_pick: HashMap<String, Pick>,
}

fn aster_value<'a>(settings: &'a crate::store::Settings, path: &[&str]) -> Option<&'a serde_json::Value> {
    path.iter().try_fold(settings.aster.as_ref()?, |value, key| value.get(key))
}

pub fn settings_of(settings: &crate::store::Settings) -> PictureSettings {
    aster_value(settings, &["eternal", "picture"]).cloned()
        .and_then(|value| serde_json::from_value(value).ok()).unwrap_or_default()
}

#[derive(Clone, Copy, Debug, PartialEq)]
pub struct Resolved { pub tuned: bool, pub look: bool, pub black_frames: bool }

/// The choices for one game: the game's own wins, then its profile's, then all consoles'. Made for this TV and the
/// console look are on unless switched off; black frames are off unless switched on (the PS2 and PS3 trials by their own
/// row, never by the all-consoles one).
pub fn resolve(p: &PictureSettings, profile: &str, game: &str, console: Option<&str>) -> Resolved {
    let own = p.games.get(game).copied().unwrap_or_default();
    let profile = p.profiles.get(profile).copied().unwrap_or_default();
    // Core 3.1.0 (M31Graphics): the console's page sits between the game and the emulator profile.
    let machine = console.and_then(|console| p.consoles.get(console)).copied().unwrap_or_default();
    let tuned = own.tuned.or(machine.tuned).or(profile.tuned).or(p.all.tuned).unwrap_or(true);
    let look = own.look.or(machine.look).or(profile.look).or(p.all.look).unwrap_or(true);
    let black_frames = match console.filter(|console| TRIAL_CONSOLES.contains(console)) {
        Some(console) => own.black_frames.or(machine.black_frames).or_else(|| p.trial.get(console).copied()).unwrap_or(false),
        None => own.black_frames.or(machine.black_frames).or(p.all.black_frames).unwrap_or(false),
    };
    Resolved { tuned, look, black_frames }
}

// ——— Consoles ———

/// The consoles drawn for a tube TV (240p era): they get the CRT look.
const TUBE: [&str; 9] = ["nes", "fds", "snes", "master-system", "mega-drive", "n64", "ps1", "saturn", "sega-cd"]; // 3.3.0: Sega CD
/// Black frames as a trial, through the BFI Presenter add-on.
pub const TRIAL_CONSOLES: [&str; 2] = ["ps2", "ps3"];

#[derive(Clone, Copy, Debug, PartialEq, Eq)]
pub enum Look { Tube, GameBoy, GameBoyColor, GameBoyAdvance, None }

pub fn look_of(console: Option<&str>) -> Look {
    match console {
        Some("gb") => Look::GameBoy,
        Some("gbc") => Look::GameBoyColor,
        Some("gba") => Look::GameBoyAdvance,
        Some(console) if TUBE.contains(&console) => Look::Tube,
        _ => Look::None,
    }
}

/// Run-ahead: the consoles that get a switch (SNES and older), and whether it starts on.
pub const RUN_AHEAD_CONSOLES: [(&str, bool); 7] = [
    ("nes", true), ("fds", false), ("snes", true), ("master-system", true), ("mega-drive", true), ("gb", true), ("gbc", true),
];

/// Cores that save and load their state fast and exactly, which run-ahead needs every frame.
const RUN_AHEAD_CORES: [&str; 17] = [
    "fceumm", "nestopia", "mesen", "quicknes", "snes9x", "snes9x2010", "bsnes", "bsnes_hd_beta", "genesis_plus_gx",
    "picodrive", "smsplus", "gearsystem", "gambatte", "sameboy", "gearboy", "mgba", "tgbdual",
];

/// The RetroArch core a launch names (`-L path`, `--libretro path` or `--libretro=path`), as its bare name ("snes9x").
pub fn retroarch_core(args: &[String]) -> Option<String> {
    let mut items = args.iter().take_while(|arg| arg.as_str() != "--");
    while let Some(arg) = items.next() {
        let path = match arg.as_str() {
            "-L" | "--libretro" => items.next().map(String::as_str),
            other => other.strip_prefix("--libretro=").or_else(|| other.strip_prefix("-L").filter(|rest| !rest.is_empty())),
        };
        if let Some(path) = path {
            let file = path.rsplit(['/', '\\']).next().unwrap_or(path);
            let stem = file.rsplit_once('.').map_or(file, |(stem, _)| stem).to_ascii_lowercase();
            return Some(stem.strip_suffix("_libretro").unwrap_or(&stem).to_owned());
        }
    }
    None
}

#[derive(Clone, Debug, PartialEq, Eq)]
pub enum RunAhead { On, Off(&'static str), NotOffered }

/// Item 19: run-ahead for this console and core.
pub fn run_ahead(p: &PictureSettings, console: Option<&str>, core: Option<&str>) -> RunAhead {
    let Some((console, default)) = console.and_then(|console| RUN_AHEAD_CONSOLES.iter().find(|(id, _)| *id == console)) else {
        return RunAhead::NotOffered;
    };
    if !p.run_ahead.get(*console).copied().unwrap_or(*default) { return RunAhead::Off("switched off for this console"); }
    match core {
        None => RunAhead::Off("no RetroArch core in the launch"),
        Some(core) if !RUN_AHEAD_CORES.contains(&core) => RunAhead::Off("this core can't run ahead"),
        Some(_) => RunAhead::On,
    }
}

// ——— Item 7: the scale, by Joey's rule ———

/// The smallest whole-number scale at which `native` fills the screen area a picture of `aspect` takes (`fit` caps the
/// screen height the scale aims at: the PC's limit for the console).
pub fn fill_scale(screen: (u32, u32), native: (u32, u32), aspect: (u32, u32), fit: u32) -> u32 {
    let (mut width, mut height) = screen;
    if height > fit && height > 0 { width = width.saturating_mul(fit) / height; height = fit; }
    let (area_width, area_height) = if u64::from(width) * u64::from(aspect.1) >= u64::from(height) * u64::from(aspect.0) {
        (height.saturating_mul(aspect.0) / aspect.1.max(1), height)
    } else {
        (width, width.saturating_mul(aspect.1) / aspect.0.max(1))
    };
    area_width.div_ceil(native.0.max(1)).max(area_height.div_ceil(native.1.max(1))).max(1)
}

#[derive(Clone, Copy, Debug, PartialEq, Eq, PartialOrd, Ord, Serialize)]
#[serde(rename_all = "camelCase")]
pub enum Tier { Light, Mid, High }

fn model_number(lower: &str, after: &str) -> Option<u32> {
    let rest = &lower[lower.find(after)? + after.len()..];
    let digits: String = rest.trim_start().chars().skip_while(|c| !c.is_ascii_digit()).take_while(char::is_ascii_digit).collect();
    digits.parse().ok()
}

/// How much one graphics card can hold, from its name: High runs the medium consoles at 4K, Mid the light ones,
/// Light (integrated graphics, or a name Core doesn't know) stays at 1080p.
pub fn gpu_tier(name: &str) -> Tier {
    let lower = name.to_ascii_lowercase();
    if lower.contains("rtx") {
        let class = model_number(&lower, "rtx").map_or(0, |number| number % 100);
        return if class >= 70 { Tier::High } else { Tier::Mid };
    }
    if lower.contains("gtx") {
        return if model_number(&lower, "gtx").is_some_and(|number| number >= 1060) { Tier::Mid } else { Tier::Light };
    }
    if lower.contains("radeon") && lower.contains("rx") {
        return match model_number(&lower, "rx").unwrap_or(0) {
            // RX 9060, 9070: the class is in the last two digits.
            number @ 9000..=9999 => if number % 100 >= 70 { Tier::High } else { Tier::Mid },
            // RX 5700 to 7900: in the hundreds.
            number @ 5000..=8999 => if number / 1000 >= 6 && number % 1000 >= 700 { Tier::High } else { Tier::Mid },
            number if number >= 570 => Tier::Mid,
            _ => Tier::Light,
        };
    }
    if lower.contains("arc") && ["a750", "a770", "b570", "b580"].iter().any(|model| lower.contains(model)) { return Tier::Mid; }
    Tier::Light
}

/// The best card in this PC (his has integrated Radeon graphics beside the RX 9070 XT).
pub fn pc_tier(names: &[String]) -> Tier {
    names.iter().map(|name| gpu_tier(name)).max().unwrap_or(Tier::Light)
}

/// How hard a console is to run, against the tier: the screen height Made for this TV aims at.
fn height_cap(console: &str, tier: Tier) -> Option<u32> {
    let weight = match console {
        "ps1" | "psp" | "dreamcast" => 0,
        "ps2" | "gc" | "wii" | "xbox" | "3ds" => 1,
        "xbox360" => 2,
        // Joey leaves PS3 alone (he has seen higher resolutions cause problems); the rest Core doesn't scale.
        _ => return None,
    };
    Some(match (weight, tier) {
        (0, Tier::High | Tier::Mid) | (1, Tier::High) => u32::MAX,
        (0, Tier::Light) | (1, Tier::Light) | (2, Tier::Mid) => 1080,
        (1, Tier::Mid) | (2, Tier::High) => 1440,
        _ => 720,
    })
}

/// Each console's own picture, and the base each emulator module scales from (Aster's video modules turn a render
/// target into a scale with `min(width / base_w, height / base_h)`, so handing them `scale × base` gives that scale).
fn native_of(console: &str, wide: bool) -> Option<((u32, u32), (u32, u32), (u32, u32), u32)> {
    let four_three = if wide { (16, 9) } else { (4, 3) };
    // (native picture, aspect on screen, module base, module's highest scale)
    Some(match console {
        "ps1" => ((320, 240), four_three, (640, 512), 16),
        "ps2" => ((640, 448), four_three, (640, 512), 12),
        "gc" | "wii" => ((640, 528), four_three, (640, 528), 12),
        "psp" => ((480, 272), (480, 272), (480, 272), 10),
        "xbox" => ((640, 480), four_three, (640, 480), 10),
        "xbox360" => ((1280, 720), (16, 9), (1280, 720), 7),
        "3ds" => ((400, 480), (400, 480), (400, 480), 18),
        "dreamcast" => ((640, 480), four_three, (640, 480), 9),
        _ => return None,
    })
}

#[derive(Clone, Copy, Debug, PartialEq, Eq, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct Tuned { pub scale: u32, pub width: u32, pub height: u32, pub target: (u32, u32) }

/// Item 7 for one console on this screen and PC: the scale and the render target to hand Aster's video module.
pub fn tuned(console: Option<&str>, screen: (u32, u32), tier: Tier, wide: bool) -> Option<Tuned> {
    let console = console?;
    let cap = height_cap(console, tier)?;
    let (native, aspect, base, max) = native_of(console, wide)?;
    let scale = fill_scale(screen, native, aspect, cap).clamp(1, max);
    Some(Tuned { scale, width: native.0 * scale, height: native.1 * scale, target: (base.0 * scale, base.1 * scale) })
}

/// Core 3.4.0 (best_settings.rs): the console's scale moved `step` steps, never below 1 and never past what fills the TV
/// (the screen without the PC's cap); the render target follows the scale.
pub fn stepped(base: Tuned, console: Option<&str>, screen: (u32, u32), wide: bool, step: i32) -> Tuned {
    if step == 0 { return base; }
    let Some((native, aspect, module, max)) = console.and_then(|console| native_of(console, wide)) else { return base };
    let top = fill_scale(screen, native, aspect, u32::MAX).clamp(1, max).max(base.scale);
    let scale = (i64::from(base.scale) + i64::from(step)).clamp(1, i64::from(top)) as u32;
    Tuned { scale, width: native.0 * scale, height: native.1 * scale, target: (module.0 * scale, module.1 * scale) }
}

/// Core 3.4.0: how many steps above the console's scale still fit the TV.
pub fn steps_to_tv(base: Tuned, console: Option<&str>, screen: (u32, u32), wide: bool) -> i32 {
    let Some((native, aspect, _, max)) = console.and_then(|console| native_of(console, wide)) else { return 0 };
    fill_scale(screen, native, aspect, u32::MAX).clamp(1, max).saturating_sub(base.scale) as i32
}

// ——— Item 21: black frames ———

#[derive(Clone, Copy, Debug, PartialEq, Eq)]
pub enum Emulator { RetroArch, DuckStation, Pcsx2, Rpcs3, Other }

pub fn emulator_of(preset: &str) -> Emulator {
    match preset {
        "retroarch" => Emulator::RetroArch,
        "duckstation" => Emulator::DuckStation,
        "pcsx2" => Emulator::Pcsx2,
        "rpcs3" => Emulator::Rpcs3,
        _ => Emulator::Other,
    }
}

/// Why black frames are off for a game (the row says it).
#[derive(Clone, Copy, Debug, PartialEq, Eq, Serialize)]
#[serde(rename_all = "camelCase")]
pub enum Why {
    NotWanted,
    OtherEmulator,
    NeedsAddOn,
    NeedsVulkan,
    Streaming,
    FrameGeneration,
    FiftyHz,
    No120,
    HardcorePick,
    HardcoreChosen,
}

#[derive(Clone, Copy, Debug, PartialEq, Eq)]
pub enum Bfi { Off(Why), On { switch_to_120: bool, hardcore_off: bool } }

impl Bfi {
    pub fn on(self) -> bool { matches!(self, Bfi::On { .. }) }
}

#[derive(Clone, Copy, Debug, Default)]
pub struct Facts {
    pub wanted: bool,
    pub emulator: Option<Emulator>,
    /// The BFI Presenter add-on is installed (its Vulkan layer registered).
    pub presenter: bool,
    /// The PS2/PS3 emulator draws with Vulkan, where the add-on works.
    pub vulkan: bool,
    pub hz_now: Option<u32>,
    pub offers_120: bool,
    pub fifty_hz: bool,
    pub frame_generation: bool,
    pub hardcore: bool,
    pub pick: Option<Pick>,
    pub streaming: bool,
}

pub fn at_120(hz: Option<u32>) -> bool { matches!(hz, Some(119 | 120)) }

/// The review's "What Core should prevent" table, one row per check, in the order the row reports them.
pub fn black_frames(facts: &Facts) -> Bfi {
    if !facts.wanted { return Bfi::Off(Why::NotWanted); }
    match facts.emulator {
        Some(Emulator::RetroArch | Emulator::DuckStation) => {}
        Some(Emulator::Pcsx2 | Emulator::Rpcs3) => {
            if !facts.presenter { return Bfi::Off(Why::NeedsAddOn); }
            if !facts.vulkan { return Bfi::Off(Why::NeedsVulkan); }
        }
        Some(Emulator::Other) | None => return Bfi::Off(Why::OtherEmulator),
    }
    // Streaming to the Thor or the Portal: the black frames would go into the stream.
    if facts.streaming { return Bfi::Off(Why::Streaming); }
    // Lossless Scaling's frame generation copies the black frames too: only one can be on.
    if facts.frame_generation { return Bfi::Off(Why::FrameGeneration); }
    // 50 doesn't fit into 120 evenly.
    if facts.fifty_hz { return Bfi::Off(Why::FiftyHz); }
    // A screen not at 120 Hz: switched for the game, or off when 120 isn't offered.
    let switch_to_120 = !at_120(facts.hz_now);
    if switch_to_120 && !facts.offers_120 { return Bfi::Off(Why::No120); }
    // RetroArch pauses hardcore while black frames are on: his pick for the game.
    let mut hardcore_off = false;
    if facts.hardcore && facts.emulator == Some(Emulator::RetroArch) {
        match facts.pick {
            Some(Pick::BlackFrames) => hardcore_off = true,
            Some(Pick::Hardcore) => return Bfi::Off(Why::HardcoreChosen),
            None => return Bfi::Off(Why::HardcorePick),
        }
    }
    Bfi::On { switch_to_120, hardcore_off }
}

/// A 50 Hz game, from its file name: a PAL region tag (or a PAL disc serial) and no NTSC one. Handhelds run at their own
/// rate in every region.
pub fn fifty_hz(console: Option<&str>, file_name: &str) -> bool {
    if !matches!(console, Some("nes" | "snes" | "master-system" | "mega-drive" | "n64" | "ps1" | "ps2" | "saturn" | "dreamcast")) {
        return false;
    }
    const PAL: [&str; 24] = ["europe", "e", "eu", "eur", "pal", "uk", "united kingdom", "germany", "g", "france", "f", "spain", "s",
        "italy", "i", "australia", "a", "sweden", "netherlands", "scandinavia", "denmark", "norway", "finland", "portugal"];
    const NTSC: [&str; 16] = ["usa", "u", "us", "japan", "j", "jp", "jpn", "world", "w", "ntsc", "ntsc-u", "ntsc-j", "ntsc-uc",
        "korea", "brazil", "canada"];
    let lower = file_name.to_ascii_lowercase();
    let mut pal = false;
    for group in lower.split(['(', '[']).skip(1).filter_map(|rest| rest.split([')', ']']).next()) {
        for part in group.split(',').map(str::trim) {
            if NTSC.contains(&part) { return false; }
            if PAL.contains(&part) { pal = true; }
        }
    }
    pal || ["sles", "sces", "sced"].iter().any(|serial| lower.contains(&format!("{serial}-")) || lower.contains(&format!("{serial}_")))
}

/// Lossless Scaling's frame generation is on for this game (it's on the list and its choice isn't Off; ×2 by default).
pub fn frame_generation(settings: &crate::store::Settings, game: &str) -> bool {
    let listed = aster_value(settings, &["eternal", "losslessGames"]).and_then(serde_json::Value::as_array)
        .is_some_and(|games| games.iter().any(|entry| entry.as_str() == Some(game)));
    listed && aster_value(settings, &["coreLosslessChoices", game, "framegen"]).and_then(serde_json::Value::as_str) != Some("off")
}

// ——— What this PC and screen are doing ———

#[derive(Clone, Copy, Debug, Default, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct Screen { pub width: u32, pub height: u32, pub hz: u32, pub offers_120: bool }

#[cfg(windows)]
mod native {
    use super::Screen;
    use std::mem::size_of;
    use std::ptr::{null, null_mut};
    use std::sync::atomic::{AtomicBool, Ordering};
    use windows_sys::Win32::Graphics::Gdi::{
        ChangeDisplaySettingsExW, EnumDisplaySettingsW, CDS_FULLSCREEN, CDS_TEST, DEVMODEW, DISP_CHANGE_SUCCESSFUL,
        DM_BITSPERPEL, DM_DISPLAYFLAGS, DM_DISPLAYFREQUENCY, DM_PELSHEIGHT, DM_PELSWIDTH, ENUM_CURRENT_SETTINGS,
    };

    /// The TV's mode was changed for a game and not yet put back.
    pub static SWITCHED: AtomicBool = AtomicBool::new(false);
    /// 3.3.0: which screen was changed (None: Windows' main one), so the same one is put back.
    static CHANGED: std::sync::Mutex<Option<Vec<u16>>> = std::sync::Mutex::new(None);

    /// The screen chosen for Core and games by Windows' name, or None for Windows' main one (screen_choice.rs, 3.3.0).
    type Device = Option<Vec<u16>>;
    fn name(device: &Device) -> *const u16 { device.as_ref().map_or(null(), |name| name.as_ptr()) }

    fn read(device: &Device, index: u32) -> Option<DEVMODEW> {
        let mut data = DEVMODEW { dmSize: size_of::<DEVMODEW>() as u16, ..DEVMODEW::default() };
        (unsafe { EnumDisplaySettingsW(name(device), index, &mut data) } != 0).then_some(data)
    }

    /// The modes at the current size that run at 119 or 120 Hz.
    fn modes_at_120<'a>(device: &'a Device, current: &'a DEVMODEW) -> impl Iterator<Item = DEVMODEW> + 'a {
        (0..4096).map_while(move |index| read(device, index)).filter(move |mode| {
            mode.dmPelsWidth == current.dmPelsWidth && mode.dmPelsHeight == current.dmPelsHeight
                && mode.dmBitsPerPel == current.dmBitsPerPel && matches!(mode.dmDisplayFrequency, 119 | 120)
                && unsafe { mode.Anonymous2.dmDisplayFlags == current.Anonymous2.dmDisplayFlags }
        })
    }

    pub fn screen() -> Option<Screen> {
        let device = crate::eternal::screen_choice::chosen_device();
        let current = read(&device, ENUM_CURRENT_SETTINGS)?;
        let offers_120 = matches!(current.dmDisplayFrequency, 119 | 120) || modes_at_120(&device, &current).next().is_some();
        Some(Screen { width: current.dmPelsWidth, height: current.dmPelsHeight, hz: current.dmDisplayFrequency, offers_120 })
    }

    /// The same size at 120 Hz (119 if that's what the TV lists), for this session only (not saved as Windows' mode).
    pub fn switch_to_120() -> Option<u32> {
        let device = crate::eternal::screen_choice::chosen_device();
        let current = read(&device, ENUM_CURRENT_SETTINGS)?;
        let mut mode = modes_at_120(&device, &current).max_by_key(|mode| mode.dmDisplayFrequency)?;
        mode.dmFields &= DM_BITSPERPEL | DM_DISPLAYFLAGS | DM_DISPLAYFREQUENCY | DM_PELSHEIGHT | DM_PELSWIDTH;
        mode.dmDriverExtra = 0;
        let apply = |flags| unsafe { ChangeDisplaySettingsExW(name(&device), &mode, null_mut(), flags, null()) == DISP_CHANGE_SUCCESSFUL };
        if !apply(CDS_TEST) || !apply(CDS_FULLSCREEN) { return None; }
        *CHANGED.lock().unwrap_or_else(|error| error.into_inner()) = device;
        OWNERS.store(1, Ordering::SeqCst);
        SWITCHED.store(true, Ordering::SeqCst);
        Some(mode.dmDisplayFrequency)
    }

    /// Core 3.4.0 (code check N0163): how many black-frames games rely on the switch. A second game started while the TV is at
    /// 120 Hz for the first one joins it, and the TV goes back only when the last of them closes.
    static OWNERS: std::sync::atomic::AtomicUsize = std::sync::atomic::AtomicUsize::new(0);

    /// Another black-frames game while Core's switch to 120 Hz is on: it holds the switch too. False when Core didn't switch.
    pub fn join() -> bool {
        if !SWITCHED.load(Ordering::SeqCst) { return false; }
        OWNERS.fetch_add(1, Ordering::SeqCst);
        true
    }

    /// Back to Windows' own mode for the TV, once no black-frames game still needs 120 Hz: (Windows took it, another game
    /// still holds it and nothing changed).
    pub fn restore_unless_held() -> (bool, bool) {
        if !SWITCHED.load(Ordering::SeqCst) { return (true, false); }
        // Join of 3.4.0: a plain compare-and-swap step down (fetch_update is deprecated on the build's toolchain).
        let mut seen = OWNERS.load(Ordering::SeqCst);
        let left = loop {
            let next = seen.saturating_sub(1);
            match OWNERS.compare_exchange_weak(seen, next, Ordering::SeqCst, Ordering::SeqCst) { Ok(_) => break next, Err(now) => seen = now }
        };
        if left > 0 { return (true, true); }
        (restore_now(), false)
    }

    fn restore_now() -> bool {
        if !SWITCHED.swap(false, Ordering::SeqCst) { return true; }
        let device = CHANGED.lock().unwrap_or_else(|error| error.into_inner()).take();
        unsafe { ChangeDisplaySettingsExW(name(&device), null(), null_mut(), 0, null()) == DISP_CHANGE_SUCCESSFUL }
    }
}

pub fn screen() -> Option<Screen> {
    #[cfg(windows)] { native::screen() }
    #[cfg(not(windows))] { None }
}

fn switch_to_120() -> Option<u32> {
    #[cfg(windows)] { native::switch_to_120() }
    #[cfg(not(windows))] { None }
}

/// Windows has HDR on for the screen Core is on (for the HDR CRT).
fn hdr_on() -> bool {
    crate::display_modes::read_modes(crate::eternal::screen_choice::chosen_id()).ok().and_then(|modes| serde_json::to_value(modes).ok()).is_some_and(|modes| {
        let selected = modes.get("selectedDisplay").cloned();
        modes.get("displays").and_then(serde_json::Value::as_array).is_some_and(|displays| displays.iter().any(|display|
            display.get("id").cloned() == selected && display.get("hdr").and_then(serde_json::Value::as_bool) == Some(true)))
    })
}

fn streaming() -> bool {
    #[cfg(windows)] { crate::gaming_mode::streaming_session() }
    #[cfg(not(windows))] { false }
}

fn this_pc() -> (Tier, String) {
    static TIER: std::sync::OnceLock<(Tier, String)> = std::sync::OnceLock::new();
    TIER.get_or_init(|| {
        #[cfg(windows)]
        let names = crate::windows_update::present_gpu_models();
        #[cfg(not(windows))]
        let names: Vec<String> = Vec::new();
        let tier = pc_tier(&names);
        let best = names.iter().max_by_key(|name| gpu_tier(name)).cloned().unwrap_or_else(|| "unknown".into());
        (tier, best)
    }).clone()
}

/// The BFI Presenter add-on's Vulkan layer is installed and registered for this user (its own installer's place).
pub fn presenter_installed() -> bool {
    #[cfg(windows)]
    {
        use winreg::{enums::{HKEY_CURRENT_USER, HKEY_LOCAL_MACHINE}, types::FromRegValue, RegKey};
        let Some(local) = std::env::var_os("LOCALAPPDATA") else { return false; };
        let folder = PathBuf::from(local).join("BFIPresenter").join("Vulkan");
        if !folder.join("BFIPresenterVK.dll").is_file() { return false; }
        let manifest = folder.join("VkLayer_BFI_presenter.json");
        if !manifest.is_file() { return false; }
        let wanted = manifest.to_string_lossy().to_ascii_lowercase();
        [HKEY_CURRENT_USER, HKEY_LOCAL_MACHINE].into_iter().any(|root| {
            RegKey::predef(root).open_subkey(r"SOFTWARE\Khronos\Vulkan\ImplicitLayers").is_ok_and(|key| {
                key.enum_values().flatten().any(|(name, value)| name.to_ascii_lowercase() == wanted
                    && u32::from_reg_value(&value).ok() == Some(0))
            })
        })
    }
    #[cfg(not(windows))] { false }
}

/// PCSX2 draws with Vulkan (its renderer 14) in its managed settings; RPCS3 unless its config says OpenGL. The add-on is a
/// Vulkan layer, so anything else would leave it idle.
pub fn draws_with_vulkan(emulator: Emulator, binary: &Path) -> bool {
    let Some(root) = binary.parent() else { return false; };
    match emulator {
        Emulator::Pcsx2 => std::fs::read_to_string(root.join("inis").join("PCSX2.ini")).ok().is_some_and(|ini| {
            crate::emulators::emulator_ini::optional_exact_value(&ini, "EmuCore/GS", "Renderer") == Some(Some("14"))
        }),
        Emulator::Rpcs3 => ["config.yml", "config/config.yml"].iter().map(|file| root.join(file)).find(|file| file.is_file())
            .and_then(|file| std::fs::read_to_string(file).ok())
            .is_none_or(|config| !config.lines().any(|line| line.trim().starts_with("Renderer:") && line.contains("OpenGL"))),
        _ => false,
    }
}

// ——— One launch ———

/// Takes the TV back to its own mode when the plan goes away without handing it on (a launch that stops early).
struct ScreenGuard { game: String }

impl Drop for ScreenGuard {
    fn drop(&mut self) {
        #[cfg(windows)]
        {
            let (back, held) = native::restore_unless_held();
            if held { crate::log::info(&format!("[core:picture] {}: closed; the TV stays at 120 Hz for another black-frames game", self.game)); return; }
            crate::log::info(&format!("[core:picture] {}: the TV is back to its own refresh rate{}", self.game,
                if back { "" } else { " (Windows didn't take it; it returns at the next mode change)" }));
        }
    }
}

pub struct Plan {
    pub game: String,
    pub console: Option<String>,
    pub emulator: Emulator,
    pub choices: Resolved,
    pub tuned: Option<Tuned>,
    pub black_frames: Bfi,
    pub hz: Option<u32>,
    /// His run-ahead switches (console id → on), for the RetroArch branch of the launch.
    pub run_ahead: HashMap<String, bool>,
    screen: Option<ScreenGuard>,
}

impl Plan {
    /// Made for this TV's render target for Aster's video module, when it applies.
    pub fn tuned_target(&self) -> Option<(u32, u32)> { self.tuned.map(|tuned| tuned.target) }

    /// The CRT switch Aster's own modules should use: with the console look on, Core's choice per console (RetroArch's
    /// comes from `retroarch` instead, so Aster's single CRT is off there).
    pub fn crt(&self) -> Option<bool> {
        if !self.choices.look { return None; }
        Some(self.emulator != Emulator::RetroArch && look_of(self.console.as_deref()) == Look::Tube)
    }

    /// Hardcore stays off for this launch: he picked black frames over it.
    pub fn hardcore_yields(&self) -> bool { matches!(self.black_frames, Bfi::On { hardcore_off: true, .. }) }

    /// The TV's change, as a cleanup that puts it back when the game closes.
    pub fn take_screen(&mut self) -> Option<VideoCleanup> {
        let guard = self.screen.take()?;
        Some(Box::new(move || drop(guard)) as VideoCleanup)
    }
}

/// Item 7, 19 and 21's decisions for one game, and the TV switched to 120 Hz when black frames need it.
pub fn for_launch(settings: &crate::store::Settings, game: &str, profile: &str, preset: &str, console: Option<&str>,
    rom: &str, binary: &Path, widescreen: bool) -> Plan {
    let p = settings_of(settings);
    let choices = resolve(&p, profile, game, console);
    let emulator = emulator_of(preset);
    let screen_now = screen();
    let (tier, card) = this_pc();
    let screen_size = screen_now.map_or((3840, 2160), |screen| (screen.width, screen.height));
    let tuned = if choices.tuned { tuned(console, screen_size, tier, widescreen) } else { None };
    // Core 3.4.0 ("Best emulator settings for each game, picked during Warp", best_settings.rs): his own choice for the game
    // first, then what was learnt on this PC, then the console's scale. A lookup, so Warp isn't longer; it rides on this
    // plan, so it is for this launch only and put back like the rest.
    let own_choice = p.games.get(game).and_then(|own| own.tuned).is_some();
    let off = super::best_settings::turned_off(settings, game);
    let learned = super::best_settings::learned(game);
    let step = super::best_settings::step_for(learned.as_ref(), off, own_choice);
    let tuned = tuned.map(|base| {
        let chosen = stepped(base, console, screen_size, widescreen, step);
        if step != 0 {
            crate::log::info(&format!("[core:best] {game}: render scale {}x (the console's {}x, {step:+} learnt on this PC)", chosen.scale, base.scale));
        }
        if !off && !own_choice {
            if let Some(exe) = binary.file_name().and_then(|name| name.to_str()) {
                super::best_settings::watch(game.to_owned(), exe.to_owned(), steps_to_tv(base, console, screen_size, widescreen));
            }
        }
        chosen
    });
    let file = Path::new(rom).file_name().and_then(|name| name.to_str()).unwrap_or(rom);
    let trial = matches!(emulator, Emulator::Pcsx2 | Emulator::Rpcs3);
    let facts = Facts {
        wanted: choices.black_frames,
        emulator: Some(emulator),
        presenter: trial && choices.black_frames && presenter_installed(),
        vulkan: trial && choices.black_frames && draws_with_vulkan(emulator, binary),
        hz_now: screen_now.map(|screen| screen.hz),
        offers_120: screen_now.is_some_and(|screen| screen.offers_120),
        fifty_hz: fifty_hz(console, file),
        frame_generation: frame_generation(settings, game),
        hardcore: crate::eternal::emu_launch::hardcore_wanted(settings, game),
        pick: p.hardcore_pick.get(game).copied(),
        streaming: choices.black_frames && streaming(),
    };
    let mut black_frames = black_frames(&facts);
    let mut hz = facts.hz_now;
    let mut guard = None;
    if let Bfi::On { switch_to_120: true, .. } = black_frames {
        match switch_to_120() {
            Some(rate) => {
                crate::log::info(&format!("[core:picture] {game}: the TV switched to {rate} Hz for black frames (from {} Hz), back after the game",
                    facts.hz_now.unwrap_or(0)));
                hz = Some(rate);
                guard = Some(ScreenGuard { game: game.to_owned() });
            }
            None => {
                crate::log::warn(&format!("[core:picture] {game}: Windows didn't take 120 Hz, so black frames stay off"));
                black_frames = Bfi::Off(Why::No120);
            }
        }
    } else if let Bfi::On { switch_to_120: false, .. } = black_frames {
        // Core 3.4.0 (N0163): already at 120 Hz because Core switched it for another game still open: hold the switch too.
        #[cfg(windows)]
        if native::join() {
            crate::log::info(&format!("[core:picture] {game}: the TV is at 120 Hz for another black-frames game; this one holds it too"));
            guard = Some(ScreenGuard { game: game.to_owned() });
        }
    }
    let shown_console = console.unwrap_or("unknown console");
    let picture = match (choices.tuned, tuned) {
        (true, Some(tuned)) => format!("made for this TV: {}x ({}x{}) for {}x{}, {} card {card}", tuned.scale, tuned.width, tuned.height,
            screen_size.0, screen_size.1, match tier { Tier::High => "high-tier", Tier::Mid => "mid-tier", Tier::Light => "light" }),
        (true, None) => "made for this TV: no scale to set for this console here".into(),
        (false, _) => "Aster's preset (Made for this TV is off)".into(),
    };
    let look = if !choices.look { "the CRT effect switch decides" } else {
        match look_of(console) { Look::Tube => "tube TV", Look::None => "none for this console", _ => "its own screen" }
    };
    let black = match black_frames {
        Bfi::On { switch_to_120, hardcore_off } => format!("on{}{}", if switch_to_120 { ", TV at 120 Hz for the game" } else { "" },
            if hardcore_off { ", hardcore off for this game (his pick)" } else { "" }),
        Bfi::Off(why) => format!("off ({})", why_text(why)),
    };
    crate::log::emulation("INFO", "config", game, format_args!(
        "[core:picture] {shown_console} in {preset}: {picture}; look: {look}; black frames: {black}"));
    Plan { game: game.to_owned(), console: console.map(str::to_owned), emulator, choices, tuned, black_frames, hz, run_ahead: p.run_ahead, screen: guard }
}

pub fn why_text(why: Why) -> &'static str {
    match why {
        Why::NotWanted => "switched off",
        Why::OtherEmulator => "this emulator has none",
        Why::NeedsAddOn => "the BFI Presenter add-on isn't installed",
        Why::NeedsVulkan => "the emulator doesn't draw with Vulkan",
        Why::Streaming => "this PC is streaming",
        Why::FrameGeneration => "Lossless Scaling's frame generation is on for this game",
        Why::FiftyHz => "a 50 Hz game",
        Why::No120 => "the screen doesn't offer 120 Hz",
        Why::HardcorePick => "hardcore is on and no pick was made for this game",
        Why::HardcoreChosen => "he picked hardcore for this game",
    }
}

// ——— RetroArch (appended config, this launch only) ———

/// Sets `key` in a RetroArch config text, replacing any earlier line for it.
pub fn set_line(config: &mut String, key: &str, value: &str) {
    let kept: String = config.lines().filter(|line| line.split_once('=').is_none_or(|(name, _)| name.trim() != key))
        .map(|line| format!("{line}\n")).collect();
    *config = kept;
    config.push_str(&format!("{key} = \"{value}\"\n"));
}

/// The video driver RetroArch's own config names (d3d11 when it names none, as Aster reads it).
fn retroarch_driver(root: &Path) -> String {
    std::fs::read_to_string(root.join("retroarch.cfg")).ok().and_then(|config| config.lines().find_map(|line| {
        let (key, value) = line.split_once('=')?;
        (key.trim() == "video_driver").then(|| value.trim().trim_matches('"').to_owned())
    })).unwrap_or_else(|| "d3d11".into())
}

/// The shader preset for a look, under RetroArch's `shaders` folder, and whether it needs RetroArch's HDR on.
pub fn look_shader(look: Look, driver: &str, hdr: bool) -> Vec<(&'static str, bool)> {
    let slang = matches!(driver, "glcore" | "d3d11" | "d3d12" | "vulkan");
    let hdr_capable = hdr && matches!(driver, "d3d11" | "d3d12" | "vulkan");
    match (look, slang) {
        (Look::Tube, true) => {
            let mut list = Vec::new();
            if hdr_capable { list.push(("shaders_slang/hdr/crt-sony-megatron-default-hdr.slangp", true)); }
            list.push(("shaders_slang/crt/crt-easymode.slangp", false));
            list
        }
        (Look::Tube, false) if driver == "gl" => vec![("shaders_glsl/crt/crt-easymode.glslp", false)],
        (Look::GameBoy, true) => vec![("shaders_slang/handheld/gameboy.slangp", false)],
        (Look::GameBoy, false) if driver == "gl" => vec![("shaders_glsl/handheld/gameboy.glslp", false)],
        (Look::GameBoyColor | Look::GameBoyAdvance, true) => vec![("shaders_slang/handheld/lcd-grid-v2.slangp", false)],
        (Look::GameBoyColor | Look::GameBoyAdvance, false) if driver == "gl" => vec![("shaders_glsl/handheld/lcd-grid-v2.glslp", false)],
        _ => Vec::new(),
    }
}

/// Facts the RetroArch branch of the launch has and this module doesn't.
pub struct RetroArchLaunch<'a> {
    pub root: Option<&'a Path>,
    /// Core's own RetroArch (its look applies only there, like Aster's graphics).
    pub managed: bool,
    /// A shader the player chose himself (his launch options or RetroArch's own setting): Core's look stays out.
    pub explicit_shader: bool,
    /// Run-ahead set in RetroArch's own settings for this profile: his choice stays.
    pub explicit_run_ahead: bool,
    pub widescreen: bool,
    pub args: &'a [String],
}

/// Items 7, 19 and 21 for a RetroArch launch: lines for the appended config, and the shader to start with.
pub fn retroarch(plan: &Plan, video: &mut String, launch: &RetroArchLaunch) -> Option<String> {
    let p_core = retroarch_core(launch.args);
    let game = plan.game.as_str();
    let console = plan.console.as_deref();
    let mut shader = None;
    // Item 7: whole-number steps for the tube and handheld consoles, and the console's look.
    if launch.managed && plan.choices.tuned && !launch.widescreen {
        set_line(video, "video_scale_integer", "true");
        set_line(video, "video_scale_integer_overscale", "false");
    }
    if launch.managed && plan.choices.look && !launch.explicit_shader {
        let look = look_of(console);
        if let Some(root) = launch.root.filter(|_| look != Look::None) {
            let driver = retroarch_driver(root);
            let hdr = hdr_on();
            let found = look_shader(look, &driver, hdr).into_iter().find(|(file, _)| root.join("shaders").join(file).is_file());
            match found {
                Some((file, needs_hdr)) => {
                    set_line(video, "video_shader_enable", "true");
                    if needs_hdr { set_line(video, "video_hdr_enable", "true"); }
                    shader = Some(root.join("shaders").join(file).to_string_lossy().into_owned());
                    crate::log::emulation("INFO", "config", game, format_args!("[core:picture] RetroArch look: {file}{}",
                        if needs_hdr { " with RetroArch's HDR on" } else { "" }));
                }
                None => crate::log::emulation("WARN", "config", game, format_args!(
                    "[core:picture] RetroArch look: no shader for this console with the {driver} driver in this RetroArch")),
            }
        }
    }
    // Item 19: run-ahead.
    let settings = RunAheadLog { game, console, core: p_core.as_deref() };
    match run_ahead_from_plan(plan, p_core.as_deref()) {
        _ if launch.explicit_run_ahead => settings.log("left to RetroArch's own setting for this profile"),
        RunAhead::On => {
            set_line(video, "run_ahead_enabled", "true");
            set_line(video, "run_ahead_frames", "1");
            set_line(video, "run_ahead_secondary_instance", "true");
            set_line(video, "run_ahead_hide_warnings", "true");
            settings.log("on, one frame, second instance");
        }
        RunAhead::Off(why) => {
            set_line(video, "run_ahead_enabled", "false");
            settings.log(&format!("off: {why}"));
        }
        RunAhead::NotOffered => settings.log("not offered for this console (SNES and older only)"),
    }
    // Item 21: black frames, and what has to give way for them.
    if plan.black_frames.on() {
        set_line(video, "video_black_frame_insertion", "1");
        set_line(video, "video_vsync", "true");
        set_line(video, "vrr_runloop_enable", "false");
        set_line(video, "video_frame_delay", "0");
        set_line(video, "video_frame_delay_auto", "false");
        if let Some(hz) = plan.hz { set_line(video, "video_refresh_rate", &format!("{hz}.000000")); }
        crate::log::emulation("INFO", "config", game, format_args!(
            "[core:picture] RetroArch black frames on: VRR (G-Sync, FreeSync) and frame delay off for this game"));
    } else {
        set_line(video, "video_black_frame_insertion", "0");
    }
    shader
}

struct RunAheadLog<'a> { game: &'a str, console: Option<&'a str>, core: Option<&'a str> }

impl RunAheadLog<'_> {
    fn log(&self, what: &str) {
        crate::log::emulation("INFO", "config", self.game, format_args!("[core:picture] run-ahead for {} ({}): {what}",
            self.console.unwrap_or("unknown console"), self.core.unwrap_or("no core")));
    }
}

fn run_ahead_from_plan(plan: &Plan, core: Option<&str>) -> RunAhead {
    let switches = PictureSettings { run_ahead: plan.run_ahead.clone(), ..PictureSettings::default() };
    run_ahead(&switches, plan.console.as_deref(), core)
}

// ——— DuckStation (its shipped effect, journaled for this launch) ———

const DUCK_CONFIG: &str = "settings.ini";
const DUCK_JOURNAL: &str = ".core-black-frames.json";
const DUCK_ERROR: &str = "Could not prepare DuckStation's black frames";
const DUCK_EFFECT: &str = "BlackFrameInsertion";

#[derive(Serialize, Deserialize, Debug, PartialEq)]
struct DuckJournal {
    /// (section, key, value before, value Core set)
    keys: Vec<(String, String, Option<String>, String)>,
    /// The stage section Core added for the effect.
    stage: String,
}

fn ini_value(text: &str, section: &str, key: &str) -> Option<String> {
    crate::emulators::emulator_ini::optional_exact_value(text, section, key).flatten().map(str::to_owned)
}

/// Takes a whole `[section]` out of an INI text.
pub fn remove_section(text: &str, section: &str) -> String {
    let mut out = String::new();
    let mut skipping = false;
    for line in text.split_inclusive('\n') {
        let header = line.trim().strip_prefix('[').and_then(|rest| rest.split_once(']')).map(|(name, _)| name.trim());
        if let Some(name) = header { skipping = name.eq_ignore_ascii_case(section); }
        if !skipping { out.push_str(line); }
    }
    out
}

/// The changes black frames need in DuckStation's settings: VSync and sync to the TV's refresh on, the effect added as the
/// last stage of the post-processing chain (any stages of a chain that was off stay off).
fn duck_changes(text: &str) -> Option<(String, DuckJournal)> {
    let count: u32 = ini_value(text, "PostProcessing", "StageCount").and_then(|value| value.parse().ok()).unwrap_or(0);
    if count >= 16 { return None; }
    let chain_on = ini_value(text, "PostProcessing", "Enabled").is_some_and(|value| value == "true");
    let mut keys = vec![
        ("Display".to_owned(), "VSync".to_owned(), "true".to_owned()),
        ("Main".to_owned(), "SyncToHostRefreshRate".to_owned(), "true".to_owned()),
        ("PostProcessing".to_owned(), "Enabled".to_owned(), "true".to_owned()),
        ("PostProcessing".to_owned(), "StageCount".to_owned(), (count + 1).to_string()),
    ];
    if !chain_on {
        keys.extend((1..=count).map(|stage| (format!("PostProcessing/Stage{stage}"), "StageEnabled".to_owned(), "false".to_owned())));
    }
    let stage = format!("PostProcessing/Stage{}", count + 1);
    let mut next = remove_section(text, &stage);
    let mut journal = DuckJournal { keys: Vec::new(), stage: stage.clone() };
    for (section, key, value) in keys {
        let before = ini_value(&next, &section, &key);
        crate::emulators::emulator_ini::set_or_add_windows(&mut next, &section, &key, &value)?;
        journal.keys.push((section, key, before, value));
    }
    if !next.ends_with('\n') { next.push('\n'); }
    next.push_str(&format!("\n[{stage}]\nShaderName = {DUCK_EFFECT}\nStageEnabled = true\n"));
    Some((next, journal))
}

/// Puts back what `duck_changes` set, where it is still as Core left it.
fn duck_undo(text: &str, journal: &DuckJournal) -> Option<String> {
    let mut next = if ini_value(text, &journal.stage, "ShaderName").as_deref() == Some(DUCK_EFFECT) {
        remove_section(text, &journal.stage)
    } else { text.to_owned() };
    for (section, key, before, applied) in journal.keys.iter().rev() {
        if ini_value(&next, section, key).as_deref() != Some(applied.as_str()) { continue; }
        match before {
            Some(value) => crate::emulators::emulator_ini::set_or_add_windows(&mut next, section, key, value)?,
            None => crate::emulators::emulator_ini::clear_windows(&mut next, section, key)?,
        }
    }
    Some(next)
}

fn duck_effect_shipped(root: &Path) -> bool {
    let file = Path::new("reshade").join("Shaders").join(format!("{DUCK_EFFECT}.fx"));
    root.join("resources").join("shaders").join(&file).is_file() || root.join("shaders").join(&file).is_file()
}

/// A previous session's black frames, still in DuckStation's settings after a crash: put back before the next launch.
pub fn duckstation_recover(root: Option<&Path>) {
    let Some(root) = root else { return; };
    if root.join(DUCK_JOURNAL).is_file() {
        match duck_restore(root) {
            Ok(()) => crate::log::info("[core:picture] DuckStation: black frames from an earlier session put back"),
            Err(error) => crate::log::warn(&format!("[core:picture] DuckStation: {error}")),
        }
    }
}

fn duck_restore(root: &Path) -> Result<(), &'static str> {
    let journal_file = root.join(DUCK_JOURNAL);
    let journal: DuckJournal = std::fs::read_to_string(&journal_file).ok().and_then(|text| serde_json::from_str(&text).ok())
        .ok_or(DUCK_ERROR)?;
    let config = root.join(DUCK_CONFIG);
    if let Some(current) = crate::emulator_bios::read_firmware_config(&config, DUCK_ERROR)? {
        let next = duck_undo(&current, &journal).ok_or(DUCK_ERROR)?;
        crate::emulator_bios::write_emulator_config(&config, Some(&current), &next, DUCK_ERROR)?;
    }
    std::fs::remove_file(journal_file).map_err(|_| DUCK_ERROR)
}

/// Item 21 in DuckStation: its shipped effect for this game; the cleanup puts its settings back.
pub fn duckstation(plan: &Plan, root: Option<&Path>) -> Option<VideoCleanup> {
    if !plan.black_frames.on() || plan.emulator != Emulator::DuckStation { return None; }
    let game = plan.game.clone();
    let Some(root) = root.map(Path::to_path_buf) else {
        crate::log::emulation("WARN", "config", &game, format_args!("[core:picture] DuckStation black frames: only in Core's own DuckStation"));
        return None;
    };
    if !duck_effect_shipped(&root) {
        crate::log::emulation("WARN", "config", &game, format_args!("[core:picture] DuckStation black frames: this DuckStation doesn't ship the effect"));
        return None;
    }
    // An earlier session's journal that couldn't be put back stays for the next try; this launch goes without.
    if root.join(DUCK_JOURNAL).exists() {
        crate::log::emulation("WARN", "config", &game, format_args!(
            "[core:picture] DuckStation black frames: an earlier session's settings aren't back yet, so not this time"));
        return None;
    }
    let result = (|| -> Result<(), &'static str> {
        let config = root.join(DUCK_CONFIG);
        let current = crate::emulator_bios::read_firmware_config(&config, DUCK_ERROR)?.ok_or(DUCK_ERROR)?;
        let (next, journal) = duck_changes(&current).ok_or(DUCK_ERROR)?;
        let saved = serde_json::to_string(&journal).map_err(|_| DUCK_ERROR)?;
        crate::emulator_bios::write_emulator_config(&root.join(DUCK_JOURNAL), None, &saved, DUCK_ERROR)?;
        if let Err(error) = crate::emulator_bios::write_emulator_config(&config, Some(&current), &next, DUCK_ERROR) {
            // Nothing changed in the settings: the journal Core just wrote goes too.
            let _ = std::fs::remove_file(root.join(DUCK_JOURNAL));
            return Err(error);
        }
        Ok(())
    })();
    match result {
        Ok(()) => {
            crate::log::emulation("INFO", "config", &game, format_args!(
                "[core:picture] DuckStation black frames on: its {DUCK_EFFECT} effect last in the chain, VSync and sync to the TV on"));
            Some(Box::new(move || {
                match duck_restore(&root) {
                    Ok(()) => crate::log::info(&format!("[core:picture] {game}: DuckStation's settings back as they were")),
                    Err(error) => crate::log::warn(&format!("[core:picture] {game}: {error}; put back at the next launch")),
                }
            }) as VideoCleanup)
        }
        Err(error) => {
            crate::log::emulation("WARN", "config", &game, format_args!("[core:picture] {error}; the game starts without them"));
            None
        }
    }
}

// ——— PS2 and PS3 trial: the BFI Presenter add-on ———

const PRESENTER_INI: &str = "BFIPresenter.ini";
const PRESENTER_MARK: &str = "; Written by Core for one game";

pub fn presenter_ini_text() -> String {
    format!("{PRESENTER_MARK} (black frames, a trial). Core takes it away when the game closes.\n\
             [BFI]\nEnabled=1\nFrames=2\nGain=1.0\nVulkanLayer=1\n")
}

/// Item 21's trial in PCSX2 and RPCS3: the add-on switches on where its ini sits beside the emulator, so Core writes one
/// for this game and takes it away after. An ini of his own there is his: Core leaves it as it is.
pub fn presenter(plan: &Plan, binary: &Path) -> Option<VideoCleanup> {
    if !matches!(plan.emulator, Emulator::Pcsx2 | Emulator::Rpcs3) { return None; }
    let game = plan.game.clone();
    let file = binary.parent()?.join(PRESENTER_INI);
    let ours = |file: &Path| std::fs::read_to_string(file).is_ok_and(|text| text.starts_with(PRESENTER_MARK));
    if file.exists() && !ours(&file) {
        crate::log::emulation("INFO", "config", &game, format_args!(
            "[core:picture] black frames trial: his own {PRESENTER_INI} is beside the emulator, so it decides"));
        return None;
    }
    if !plan.black_frames.on() {
        if file.exists() && std::fs::remove_file(&file).is_ok() {
            crate::log::info("[core:picture] black frames trial: Core's ini from an earlier session taken away");
        }
        return None;
    }
    if std::fs::write(&file, presenter_ini_text()).is_err() {
        crate::log::emulation("WARN", "config", &game, format_args!("[core:picture] black frames trial: couldn't write {PRESENTER_INI}"));
        return None;
    }
    crate::log::emulation("INFO", "config", &game, format_args!(
        "[core:picture] black frames trial on through BFI Presenter ({PRESENTER_INI} beside the emulator for this game)"));
    Some(Box::new(move || {
        if ours(&file) && std::fs::remove_file(&file).is_ok() {
            crate::log::info(&format!("[core:picture] {game}: black frames trial ini taken away"));
        }
    }) as VideoCleanup)
}

/// Two cleanups in order: `first`, then `then`.
pub fn chain(first: Option<VideoCleanup>, then: Option<VideoCleanup>) -> Option<VideoCleanup> {
    match (first, then) {
        (Some(first), Some(then)) => Some(Box::new(move || { first(); then(); }) as VideoCleanup),
        (first, then) => first.or(then),
    }
}

// ——— What the rows show (Emulation graphics, the Now Playing tile) ———

#[derive(Serialize, Default)]
#[serde(rename_all = "camelCase")]
pub struct GameStatus {
    pub console: Option<String>,
    pub preset: Option<String>,
    /// "retroarch" | "duckstation" | "trial" | "other"
    pub black_frames_kind: &'static str,
    /// On at the game's next start.
    pub black_frames_on: bool,
    /// What would keep them off if he switched them on (null: nothing).
    pub black_frames_blocker: Option<Why>,
    pub hardcore: bool,
    pub fifty_hz: bool,
    pub run_ahead_offered: bool,
    /// The game's core can run ahead (null: no core named).
    pub run_ahead_core: Option<bool>,
    pub tuned: Option<Tuned>,
    /// Core 3.4.0 (best_settings.rs): what Core picks for this game at its next start, for the game's page.
    pub best: Option<super::best_settings::Pick>,
}

#[derive(Serialize, Default)]
#[serde(rename_all = "camelCase")]
pub struct Status {
    pub screen: Option<Screen>,
    pub hdr: bool,
    pub tier: Option<Tier>,
    pub presenter: bool,
    pub streaming: bool,
    pub game: Option<GameStatus>,
}

fn game_status(settings: &crate::store::Settings, user: &crate::store::UserData, id: &str, screen: Option<Screen>, presenter: bool,
    streaming: bool, tier: Tier) -> Option<GameStatus> {
    let source = id.strip_prefix("custom:")?;
    let custom = user.custom.iter().find(|entry| entry.id == source && entry.rom_path.is_some())?;
    let preset = crate::emulators::emulated_game_preset(user, source);
    let console = crate::emulators::game_emulation_platform(custom, settings).map(str::to_owned);
    let emulator = preset.as_deref().map_or(Emulator::Other, emulator_of);
    let p = settings_of(settings);
    let profile = custom.emulator_profile.clone().unwrap_or_default();
    let choices = resolve(&p, &profile, id, console.as_deref());
    let rom = custom.rom_path.as_deref().unwrap_or_default();
    let file = Path::new(rom).file_name().and_then(|name| name.to_str()).unwrap_or(rom);
    let binary = PathBuf::from(crate::library::real_path(&custom.path));
    let trial = matches!(emulator, Emulator::Pcsx2 | Emulator::Rpcs3);
    let mut facts = Facts {
        wanted: true,
        emulator: Some(emulator),
        presenter,
        vulkan: trial && draws_with_vulkan(emulator, &binary),
        hz_now: screen.map(|screen| screen.hz),
        offers_120: screen.is_some_and(|screen| screen.offers_120),
        fifty_hz: fifty_hz(console.as_deref(), file),
        frame_generation: frame_generation(settings, id),
        hardcore: crate::eternal::emu_launch::hardcore_wanted(settings, id),
        pick: p.hardcore_pick.get(id).copied(),
        streaming,
    };
    let blocker = match black_frames(&facts) { Bfi::Off(why) => Some(why), Bfi::On { .. } => None };
    facts.wanted = choices.black_frames;
    let core = retroarch_core(&custom.args);
    let offered = RUN_AHEAD_CONSOLES.iter().any(|(id, _)| Some(*id) == console.as_deref());
    Some(GameStatus {
        black_frames_kind: match emulator {
            Emulator::RetroArch => "retroarch", Emulator::DuckStation => "duckstation",
            Emulator::Pcsx2 | Emulator::Rpcs3 => "trial", Emulator::Other => "other",
        },
        black_frames_on: black_frames(&facts).on(),
        black_frames_blocker: blocker,
        hardcore: facts.hardcore,
        fifty_hz: facts.fifty_hz,
        run_ahead_offered: offered && emulator == Emulator::RetroArch,
        run_ahead_core: core.as_deref().map(|core| RUN_AHEAD_CORES.contains(&core)),
        tuned: tuned(console.as_deref(), screen.map_or((3840, 2160), |screen| (screen.width, screen.height)), tier, false),
        best: Some({
            let off = super::best_settings::turned_off(settings, id);
            let own = p.games.get(id).and_then(|choice| choice.tuned).is_some();
            let learned = super::best_settings::learned(id);
            let step = super::best_settings::step_for(learned.as_ref(), off, own);
            let size = screen.map_or((3840, 2160), |screen| (screen.width, screen.height));
            let scale = tuned(console.as_deref(), size, tier, false).map(|base| stepped(base, console.as_deref(), size, false, step).scale);
            super::best_settings::Pick { off, own, step, scale, line: super::best_settings::pick_words(off, own, learned.as_ref()) }
        }),
        console,
        preset,
    })
}

/// The screen, the add-on and (for a game) what its rows should say. Reads the display and the registry: off the
/// interface thread.
#[tauri::command]
pub async fn picture_status(app: tauri::AppHandle, game: Option<String>) -> Result<Status, String> {
    use tauri::Manager;
    tauri::async_runtime::spawn_blocking(move || {
        let screen = screen();
        let presenter = presenter_installed();
        let streaming = streaming();
        let (tier, _) = this_pc();
        let state = app.state::<crate::store::AppState>();
        // Core 3.4.0 (code check N0162): only the settings and this one game are copied under the lock. game_status reads the
        // emulator's path and config files, which on a sleeping or unplugged drive held every other user of the data waiting.
        let copied = {
            let user = state.user.lock().unwrap_or_else(|error| error.into_inner());
            let source = game.as_deref().and_then(|id| id.strip_prefix("custom:"));
            crate::store::UserData {
                settings: user.settings.clone(),
                custom: user.custom.iter().filter(|entry| Some(entry.id.as_str()) == source).cloned().collect(),
                ..Default::default()
            }
        };
        let game = game.as_deref().and_then(|id| game_status(&copied.settings, &copied, id, screen, presenter, streaming, tier));
        Ok(Status { screen, hdr: hdr_on(), tier: Some(tier), presenter, streaming, game })
    }).await.map_err(|error| error.to_string())?
}

#[cfg(test)]
mod tests {
    use super::*;

    fn settings(json: serde_json::Value) -> PictureSettings { serde_json::from_value(json).unwrap() }

    #[test]
    fn joeys_rule_is_the_smallest_whole_number_scale_that_fills_the_screen() {
        let uhd = (3840, 2160);
        // DuckStation's own labels: 9x for 4K, 5x for 1080p, 6x for 1440p (PS1 draws 240 lines).
        assert_eq!(fill_scale(uhd, (320, 240), (4, 3), u32::MAX), 9);
        assert_eq!(fill_scale((1920, 1080), (320, 240), (4, 3), u32::MAX), 5);
        assert_eq!(fill_scale((2560, 1440), (320, 240), (4, 3), u32::MAX), 6);
        // PS2 (448 lines): 4x stops short of 2160, 5x fills it.
        assert_eq!(fill_scale(uhd, (640, 448), (4, 3), u32::MAX), 5);
        // GameCube's 528-line frame, PSP's own 16:9 screen, Xbox 360's 720p.
        assert_eq!(fill_scale(uhd, (640, 528), (4, 3), u32::MAX), 5);
        assert_eq!(fill_scale(uhd, (480, 272), (480, 272), u32::MAX), 8);
        assert_eq!(fill_scale(uhd, (1280, 720), (16, 9), u32::MAX), 3);
        // Widescreen fills the width.
        assert_eq!(fill_scale(uhd, (640, 448), (16, 9), u32::MAX), 6);
        // The PC's cap: a PS2 game aims at 1440 lines on a mid-tier card.
        assert_eq!(fill_scale(uhd, (640, 448), (4, 3), 1440), 4);
        // Never below 1.
        assert_eq!(fill_scale((640, 480), (1280, 720), (16, 9), u32::MAX), 1);
    }

    #[test]
    fn best_settings_step_the_scale_but_never_past_what_fills_the_tv() {
        let uhd = (3840, 2160);
        let mid = tuned(Some("ps2"), uhd, Tier::Mid, false).unwrap();
        assert_eq!(mid.scale, 4);
        assert_eq!(steps_to_tv(mid, Some("ps2"), uhd, false), 1, "the PC's cap leaves one step to the TV");
        let up = stepped(mid, Some("ps2"), uhd, false, 3);
        assert_eq!((up.scale, up.target), (5, (3200, 2560)), "clamped at what fills the TV");
        let down = stepped(mid, Some("ps2"), uhd, false, -2);
        assert_eq!((down.scale, down.width, down.height), (2, 1280, 896));
        assert_eq!(stepped(mid, Some("ps2"), uhd, false, -9).scale, 1);
        let high = tuned(Some("ps2"), uhd, Tier::High, false).unwrap();
        assert_eq!(steps_to_tv(high, Some("ps2"), uhd, false), 0);
        assert_eq!(stepped(high, Some("ps3"), uhd, false, -1), high, "a console Core doesn't scale stays as it is");
    }

    #[test]
    fn made_for_this_tv_hands_each_module_its_own_base() {
        let uhd = (3840, 2160);
        let ps2 = tuned(Some("ps2"), uhd, Tier::High, false).unwrap();
        assert_eq!((ps2.scale, ps2.target), (5, (3200, 2560)));
        // PCSX2's module: min(3200 / 640, 2560 / 512) = 5.
        assert_eq!((ps2.target.0 / 640).min(ps2.target.1 / 512), 5);
        let ps1 = tuned(Some("ps1"), uhd, Tier::High, false).unwrap();
        assert_eq!((ps1.target.0 / 640).min(ps1.target.1 / 512), 9);
        assert_eq!((ps1.width, ps1.height), (2880, 2160));
        let gc = tuned(Some("gc"), uhd, Tier::High, false).unwrap();
        assert_eq!((gc.target.0 / 640).min(gc.target.1 / 528), 5);
        // The PC holds it: a mid-tier card runs PS2 at 1440 lines, a light one at 1080, light consoles at 4K on mid.
        assert_eq!(tuned(Some("ps2"), uhd, Tier::Mid, false).unwrap().scale, 4);
        assert_eq!(tuned(Some("ps2"), uhd, Tier::Light, false).unwrap().scale, 3);
        assert_eq!(tuned(Some("ps1"), uhd, Tier::Mid, false).unwrap().scale, 9);
        assert_eq!(tuned(Some("xbox360"), uhd, Tier::High, false).unwrap().scale, 2);
        // PS3 is left alone; RetroArch's consoles get whole-number output steps instead.
        assert!(tuned(Some("ps3"), uhd, Tier::High, false).is_none());
        assert!(tuned(Some("snes"), uhd, Tier::High, false).is_none());
        assert!(tuned(None, uhd, Tier::High, false).is_none());
    }

    #[test]
    fn graphics_cards_by_name() {
        assert_eq!(gpu_tier("AMD Radeon RX 9070 XT"), Tier::High);
        assert_eq!(gpu_tier("AMD Radeon RX 9060 XT"), Tier::Mid);
        assert_eq!(gpu_tier("AMD Radeon RX 7800 XT"), Tier::High);
        assert_eq!(gpu_tier("AMD Radeon RX 6600"), Tier::Mid);
        assert_eq!(gpu_tier("AMD Radeon RX 580"), Tier::Mid);
        assert_eq!(gpu_tier("NVIDIA GeForce RTX 4070 Ti"), Tier::High);
        assert_eq!(gpu_tier("NVIDIA GeForce RTX 3060"), Tier::Mid);
        assert_eq!(gpu_tier("NVIDIA GeForce GTX 1050"), Tier::Light);
        assert_eq!(gpu_tier("AMD Radeon(TM) 610M"), Tier::Light);
        assert_eq!(gpu_tier("Intel(R) UHD Graphics 770"), Tier::Light);
        // His PC: the integrated Radeon beside the RX 9070 XT.
        assert_eq!(pc_tier(&["AMD Radeon(TM) 610M".into(), "AMD Radeon RX 9070 XT".into()]), Tier::High);
        assert_eq!(pc_tier(&[]), Tier::Light);
    }

    #[test]
    fn looks_per_console() {
        for console in ["nes", "snes", "mega-drive", "master-system", "n64", "ps1"] { assert_eq!(look_of(Some(console)), Look::Tube, "{console}"); }
        assert_eq!(look_of(Some("gb")), Look::GameBoy);
        assert_eq!(look_of(Some("gbc")), Look::GameBoyColor);
        assert_eq!(look_of(Some("gba")), Look::GameBoyAdvance);
        assert_eq!(look_of(Some("ps2")), Look::None);
        // The HDR CRT first when Windows has HDR on and the driver can show it, the plain CRT after it.
        let tube = look_shader(Look::Tube, "d3d11", true);
        assert_eq!(tube[0], ("shaders_slang/hdr/crt-sony-megatron-default-hdr.slangp", true));
        assert_eq!(tube[1].0, "shaders_slang/crt/crt-easymode.slangp");
        assert_eq!(look_shader(Look::Tube, "glcore", true), vec![("shaders_slang/crt/crt-easymode.slangp", false)]);
        assert_eq!(look_shader(Look::GameBoy, "vulkan", false), vec![("shaders_slang/handheld/gameboy.slangp", false)]);
        assert_eq!(look_shader(Look::GameBoyAdvance, "gl", false), vec![("shaders_glsl/handheld/lcd-grid-v2.glslp", false)]);
        assert!(look_shader(Look::Tube, "sdl2", false).is_empty());
        // Aster's own CRT switch: Core's tube choice for DuckStation, off for RetroArch (Core's shader instead).
        let plan = |emulator, console: &str, look| Plan { game: "g".into(), console: Some(console.into()), emulator,
            choices: Resolved { tuned: true, look, black_frames: false }, tuned: None, black_frames: Bfi::Off(Why::NotWanted), hz: None, run_ahead: HashMap::new(), screen: None };
        assert_eq!(plan(Emulator::DuckStation, "ps1", true).crt(), Some(true));
        assert_eq!(plan(Emulator::Pcsx2, "ps2", true).crt(), Some(false));
        assert_eq!(plan(Emulator::RetroArch, "snes", true).crt(), Some(false));
        assert_eq!(plan(Emulator::DuckStation, "ps1", false).crt(), None);
    }

    #[test]
    fn run_ahead_defaults_and_cores() {
        let none = PictureSettings::default();
        for (console, core) in [("nes", "fceumm"), ("snes", "snes9x"), ("mega-drive", "genesis_plus_gx"), ("master-system", "genesis_plus_gx"),
            ("gb", "mgba"), ("gbc", "mgba")] {
            assert_eq!(run_ahead(&none, Some(console), Some(core)), RunAhead::On, "{console}");
        }
        // Famicom Disk System has a switch, off until he turns it on.
        assert!(matches!(run_ahead(&none, Some("fds"), Some("fceumm")), RunAhead::Off(_)));
        // Heavier consoles get no switch.
        for console in ["gba", "n64", "nds", "ps1"] { assert_eq!(run_ahead(&none, Some(console), Some("mgba")), RunAhead::NotOffered, "{console}"); }
        // Only when the core can.
        assert_eq!(run_ahead(&none, Some("snes"), Some("some_other_core")), RunAhead::Off("this core can't run ahead"));
        assert_eq!(run_ahead(&none, Some("snes"), None), RunAhead::Off("no RetroArch core in the launch"));
        // His switches.
        let mine = settings(serde_json::json!({"runAhead": {"snes": false, "fds": true}}));
        assert_eq!(run_ahead(&mine, Some("snes"), Some("snes9x")), RunAhead::Off("switched off for this console"));
        assert_eq!(run_ahead(&mine, Some("fds"), Some("fceumm")), RunAhead::On);
        // The core from the launch's arguments.
        let args = |list: &[&str]| list.iter().map(|arg| arg.to_string()).collect::<Vec<_>>();
        assert_eq!(retroarch_core(&args(&["-L", r"C:\RA\cores\snes9x_libretro.dll", "game.sfc"])).as_deref(), Some("snes9x"));
        assert_eq!(retroarch_core(&args(&["--libretro=cores/mgba_libretro.dll", "--", "x.gba"])).as_deref(), Some("mgba"));
        assert_eq!(retroarch_core(&args(&["game.sfc"])), None);
    }

    #[test]
    fn a_consoles_page_sits_between_the_game_and_the_profile() {
        let p: PictureSettings = serde_json::from_value(serde_json::json!({
            "all": {"look": true},
            "profiles": {"ra": {"look": true, "tuned": true}},
            "consoles": {"snes": {"look": false, "blackFrames": true}, "ps2": {"blackFrames": true}},
            "games": {"g1": {"look": true}},
        })).unwrap();
        assert!(!resolve(&p, "ra", "g2", Some("snes")).look);
        assert!(resolve(&p, "ra", "g1", Some("snes")).look);
        assert!(resolve(&p, "ra", "g2", Some("snes")).black_frames);
        assert!(!resolve(&p, "ra", "g2", Some("nes")).black_frames);
        assert!(resolve(&p, "pcsx2", "g3", Some("ps2")).black_frames);
    }

    #[test]
    fn choices_follow_game_then_profile_then_all() {
        let p = settings(serde_json::json!({
            "all": {"blackFrames": true, "look": false},
            "profiles": {"ra": {"look": true, "blackFrames": false}},
            "games": {"g1": {"tuned": false, "blackFrames": false}},
            "trial": {"ps2": true}
        }));
        assert_eq!(resolve(&PictureSettings::default(), "ra", "g0", Some("snes")), Resolved { tuned: true, look: true, black_frames: false });
        assert_eq!(resolve(&p, "ra", "g0", Some("snes")), Resolved { tuned: true, look: true, black_frames: true });
        assert_eq!(resolve(&p, "ra", "g1", Some("snes")), Resolved { tuned: false, look: true, black_frames: false });
        assert_eq!(resolve(&p, "other", "g0", Some("snes")).look, false);
        // PS2 and PS3 follow their own trial row, never the all-consoles one.
        assert!(resolve(&p, "pcsx2", "g2", Some("ps2")).black_frames);
        assert!(!resolve(&p, "rpcs3", "g3", Some("ps3")).black_frames);
        // Settings that can't be read are no settings, never an error.
        let settings_with = |aster| crate::store::Settings { aster: Some(aster), ..Default::default() };
        assert!(settings_of(&settings_with(serde_json::json!({"eternal": {"picture": "nonsense"}}))).games.is_empty());
    }

    fn ready() -> Facts {
        Facts { wanted: true, emulator: Some(Emulator::RetroArch), hz_now: Some(120), offers_120: true, ..Facts::default() }
    }

    #[test]
    fn black_frames_are_off_by_default_and_only_in_retroarch_duckstation_and_the_trial() {
        assert_eq!(black_frames(&Facts { wanted: false, ..ready() }), Bfi::Off(Why::NotWanted));
        assert_eq!(black_frames(&ready()), Bfi::On { switch_to_120: false, hardcore_off: false });
        assert!(black_frames(&Facts { emulator: Some(Emulator::DuckStation), ..ready() }).on());
        for other in [Some(Emulator::Other), None] {
            assert_eq!(black_frames(&Facts { emulator: other, ..ready() }), Bfi::Off(Why::OtherEmulator));
        }
        // PS2 and PS3: only with the add-on already installed, and drawing with Vulkan.
        let trial = Facts { emulator: Some(Emulator::Pcsx2), ..ready() };
        assert_eq!(black_frames(&trial), Bfi::Off(Why::NeedsAddOn));
        assert_eq!(black_frames(&Facts { presenter: true, ..trial }), Bfi::Off(Why::NeedsVulkan));
        assert!(black_frames(&Facts { presenter: true, vulkan: true, emulator: Some(Emulator::Rpcs3), ..ready() }).on());
    }

    #[test]
    fn table_row_a_screen_not_at_120() {
        // Switched to 120 for the game (and back after) when the TV offers it…
        assert_eq!(black_frames(&Facts { hz_now: Some(60), ..ready() }), Bfi::On { switch_to_120: true, hardcore_off: false });
        // …119 counts as 120…
        assert_eq!(black_frames(&Facts { hz_now: Some(119), offers_120: false, ..ready() }), Bfi::On { switch_to_120: false, hardcore_off: false });
        // …and off, saying so, when it doesn't.
        assert_eq!(black_frames(&Facts { hz_now: Some(60), offers_120: false, ..ready() }), Bfi::Off(Why::No120));
        assert_eq!(black_frames(&Facts { hz_now: None, offers_120: false, ..ready() }), Bfi::Off(Why::No120));
    }

    #[test]
    fn table_row_vrr_and_frame_delay_give_way_in_retroarch() {
        let plan = Plan { game: "g".into(), console: Some("snes".into()), emulator: Emulator::RetroArch,
            choices: Resolved { tuned: false, look: false, black_frames: true }, tuned: None,
            black_frames: Bfi::On { switch_to_120: false, hardcore_off: false }, hz: Some(120), run_ahead: HashMap::new(), screen: None };
        let mut video = String::from("vrr_runloop_enable = \"true\"\nvideo_frame_delay = \"8\"\n");
        let args = vec!["-L".to_owned(), "cores/snes9x_libretro.dll".to_owned()];
        let launch = RetroArchLaunch { root: None, managed: true, explicit_shader: false, explicit_run_ahead: false, widescreen: false, args: &args };
        retroarch(&plan, &mut video, &launch);
        for line in ["video_black_frame_insertion = \"1\"", "vrr_runloop_enable = \"false\"", "video_frame_delay = \"0\"",
            "video_frame_delay_auto = \"false\"", "video_vsync = \"true\"", "video_refresh_rate = \"120.000000\""] {
            assert!(video.contains(line), "{line} in {video}");
        }
        // Each key once: the earlier values are replaced, not repeated.
        assert_eq!(video.matches("vrr_runloop_enable").count(), 1);
        assert_eq!(video.matches("video_frame_delay =").count(), 1);
        // Off writes no black frames and leaves VRR and frame delay alone.
        let off = Plan { black_frames: Bfi::Off(Why::NotWanted), ..plan };
        let mut video = String::from("vrr_runloop_enable = \"true\"\n");
        retroarch(&off, &mut video, &launch);
        assert!(video.contains("video_black_frame_insertion = \"0\""));
        assert!(video.contains("vrr_runloop_enable = \"true\""));
    }

    #[test]
    fn table_row_lossless_scaling_frame_generation() {
        assert_eq!(black_frames(&Facts { frame_generation: true, ..ready() }), Bfi::Off(Why::FrameGeneration));
        // Its setting: on the list with any choice but Off (×2 when none is stored).
        let with = |aster| crate::store::Settings { aster: Some(aster), ..Default::default() };
        assert!(frame_generation(&with(serde_json::json!({"eternal": {"losslessGames": ["g"]}})), "g"));
        assert!(!frame_generation(&with(serde_json::json!({"eternal": {"losslessGames": ["g"]}, "coreLosslessChoices": {"g": {"framegen": "off"}}})), "g"));
        assert!(!frame_generation(&with(serde_json::json!({"eternal": {"losslessGames": []}})), "g"));
    }

    #[test]
    fn table_row_fifty_hz_games() {
        assert_eq!(black_frames(&Facts { fifty_hz: true, ..ready() }), Bfi::Off(Why::FiftyHz));
        assert!(fifty_hz(Some("n64"), "Legend of Zelda, The - Ocarina of Time (Europe) (En,Fr,De).z64"));
        assert!(fifty_hz(Some("snes"), "Super Metroid (E).sfc"));
        assert!(fifty_hz(Some("ps1"), "Crash Bandicoot [SCES-00344].chd"));
        assert!(!fifty_hz(Some("n64"), "Legend of Zelda, The - Ocarina of Time (USA).z64"));
        assert!(!fifty_hz(Some("mega-drive"), "Sonic The Hedgehog (USA, Europe).md"));
        assert!(!fifty_hz(Some("snes"), "Chrono Trigger.sfc"));
        // Handhelds run at their own rate everywhere.
        assert!(!fifty_hz(Some("gba"), "Pokemon - Emerald Version (Europe).gba"));
    }

    #[test]
    fn table_row_hardcore_asks_which_one() {
        let hardcore = Facts { hardcore: true, ..ready() };
        assert_eq!(black_frames(&hardcore), Bfi::Off(Why::HardcorePick));
        assert_eq!(black_frames(&Facts { pick: Some(Pick::Hardcore), ..hardcore }), Bfi::Off(Why::HardcoreChosen));
        assert_eq!(black_frames(&Facts { pick: Some(Pick::BlackFrames), ..hardcore }), Bfi::On { switch_to_120: false, hardcore_off: true });
        // Only RetroArch pauses hardcore for them.
        assert!(black_frames(&Facts { emulator: Some(Emulator::DuckStation), ..hardcore }).on());
        let plan = Plan { game: "g".into(), console: None, emulator: Emulator::RetroArch, choices: Resolved { tuned: true, look: true, black_frames: true },
            tuned: None, black_frames: Bfi::On { switch_to_120: false, hardcore_off: true }, hz: None, run_ahead: HashMap::new(), screen: None };
        assert!(plan.hardcore_yields());
    }

    #[test]
    fn table_row_streaming_to_a_handheld() {
        assert_eq!(black_frames(&Facts { streaming: true, ..ready() }), Bfi::Off(Why::Streaming));
    }

    #[test]
    fn duckstation_gets_its_effect_last_and_everything_back() {
        let before = "[Main]\nSettingsVersion = 3\n\n[Display]\nVSync = false\n\n[PostProcessing]\nEnabled = true\nStageCount = 1\n\n\
                      [PostProcessing/Stage1]\nShaderName = crt-lottes\nStageEnabled = true\n";
        let (next, journal) = duck_changes(before).unwrap();
        assert_eq!(ini_value(&next, "Display", "VSync").as_deref(), Some("true"));
        assert_eq!(ini_value(&next, "Main", "SyncToHostRefreshRate").as_deref(), Some("true"));
        assert_eq!(ini_value(&next, "PostProcessing", "StageCount").as_deref(), Some("2"));
        assert_eq!(ini_value(&next, "PostProcessing/Stage2", "ShaderName").as_deref(), Some(DUCK_EFFECT));
        assert_eq!(ini_value(&next, "PostProcessing/Stage1", "ShaderName").as_deref(), Some("crt-lottes"));
        let back = duck_undo(&next, &journal).unwrap();
        assert_eq!(ini_value(&back, "Display", "VSync").as_deref(), Some("false"));
        assert_eq!(ini_value(&back, "Main", "SyncToHostRefreshRate"), None);
        assert_eq!(ini_value(&back, "PostProcessing", "StageCount").as_deref(), Some("1"));
        assert!(!back.contains(DUCK_EFFECT));
        // A chain that was off: its own stages stay off while the effect runs, and come back as they were.
        let off = "[PostProcessing]\nEnabled = false\nStageCount = 1\n\n[PostProcessing/Stage1]\nShaderName = crt-lottes\n";
        let (next, journal) = duck_changes(off).unwrap();
        assert_eq!(ini_value(&next, "PostProcessing/Stage1", "StageEnabled").as_deref(), Some("false"));
        let back = duck_undo(&next, &journal).unwrap();
        assert_eq!(ini_value(&back, "PostProcessing", "Enabled").as_deref(), Some("false"));
        assert_eq!(ini_value(&back, "PostProcessing/Stage1", "StageEnabled"), None);
        // Something he changed while it ran stays his.
        let (mut next, journal) = duck_changes(before).unwrap();
        crate::emulators::emulator_ini::set_or_add_windows(&mut next, "Display", "VSync", "false").unwrap();
        assert_eq!(ini_value(&duck_undo(&next, &journal).unwrap(), "Display", "VSync").as_deref(), Some("false"));
    }

    #[test]
    fn the_trial_ini_is_marked_as_cores() {
        let text = presenter_ini_text();
        assert!(text.starts_with(PRESENTER_MARK));
        assert!(text.contains("[BFI]\nEnabled=1"));
        assert!(text.contains("VulkanLayer=1"));
    }

    #[test]
    fn config_lines_replace_earlier_ones() {
        let mut config = String::from("a = \"1\"\nvideo_vsync = \"false\"\nb = \"2\"\n");
        set_line(&mut config, "video_vsync", "true");
        assert_eq!(config, "a = \"1\"\nb = \"2\"\nvideo_vsync = \"true\"\n");
        assert_eq!(remove_section("[A]\nx=1\n[B]\ny=2\n[C]\nz=3\n", "B"), "[A]\nx=1\n[C]\nz=3\n");
    }
}
