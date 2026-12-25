//! Core 3.0.0: which key or command each emulator takes for the right stick's four shortcuts (save, load, fast-forward,
//! rewind). Pure tables, tested below; ingame/mod.rs sends them.
//!
//! Where Core's own shortcut scheme is written into the emulator (emulator_hotkeys.rs: F2 save, F4 load, F9 fast-forward,
//! F3 rewind, the selected slot), those keys are used, since the scheme may have replaced the emulator's own. Where it
//! isn't (the scheme is off, or the emulator hasn't been opened since), the emulator's own default keys are used, but only
//! the ones Core is sure of; anything else is "not set" and the dial says so instead of pressing a guess. RetroArch goes
//! through its local command port when it answers (the scheme turns it on), else its default keys.

/// The four actions on the right stick.
#[derive(Clone, Copy, PartialEq, Eq, Debug)]
pub enum EmuAction { Save, Load, FastForward, Rewind }

impl EmuAction {
    pub fn from_id(id: &str) -> Option<Self> {
        Some(match id {
            "emu.save" => Self::Save,
            "emu.load" => Self::Load,
            "emu.ffToggle" => Self::FastForward,
            "emu.rewind" => Self::Rewind,
            _ => return None,
        })
    }
    pub fn id(self) -> &'static str {
        match self { Self::Save => "emu.save", Self::Load => "emu.load", Self::FastForward => "emu.ffToggle", Self::Rewind => "emu.rewind" }
    }
}

/// Modifier keys held with a tap.
pub const SHIFT: u8 = 1;
pub const CTRL: u8 = 2;

/// How one action reaches the emulator.
#[derive(Clone, Copy, PartialEq, Eq, Debug)]
pub enum Way {
    /// A key tapped once, with Shift and/or Ctrl held (a toggle or a one-off: save, load, a fast-forward toggle).
    Tap { vk: u16, mods: u8 },
    /// Keys tapped one after the other (MAME: Shift+F7, then the slot's key).
    Seq(&'static [(u16, u8)]),
    /// A key held down for as long as the stick is (rewind), or, for a toggle, from on until off (fast-forward in
    /// emulators whose key only works while held: PPSSPP, Dolphin, Mesen, melonDS, Mednafen).
    Hold { vk: u16 },
    /// A key tapped again every `every_ms` while the stick is held (PPSSPP's rewind steps back one snapshot a press).
    Repeat { vk: u16, every_ms: u64 },
    /// RetroArch's command port; `repeat` sends it every 50 ms while held (REWIND), otherwise once.
    Retro { command: &'static str, repeat: bool },
    /// The emulator can't do it at all (no rewind on PlayStation 2).
    Cannot,
    /// It can, but Core doesn't know its key here (the scheme isn't written and the default isn't certain).
    NotSet,
}

/// One emulator Core knows by its program's name.
#[derive(Clone, Copy, Debug)]
pub struct Emulator {
    /// The start of its program's file name, lower case.
    pub program: &'static str,
    pub name: &'static str,
    /// What it plays, for "PlayStation 2 can't".
    pub console: &'static str,
    /// Core writes its shortcut scheme into this one (emulator_hotkeys.rs coverage).
    pub scheme: bool,
    /// It has save states at all.
    pub states: bool,
    pub rewind: bool,
}

const fn emu(program: &'static str, name: &'static str, console: &'static str, scheme: bool, states: bool, rewind: bool) -> Emulator {
    Emulator { program, name, console, scheme, states, rewind }
}

/// Every emulator Core recognises in front (Mark III item 12: beyond the five with Core's scheme). Order matters only
/// where one name starts another.
pub const EMULATORS: &[Emulator] = &[
    emu("retroarch", "RetroArch", "this core", true, true, true),
    emu("duckstation", "DuckStation", "PlayStation", true, true, true),
    emu("pcsx2", "PCSX2", "PlayStation 2", true, true, false),
    emu("ppsspp", "PPSSPP", "PSP", true, true, true),
    emu("dolphin", "Dolphin", "GameCube and Wii", true, true, false),
    emu("mgba", "mGBA", "Game Boy Advance", false, true, true),
    emu("mesen", "Mesen", "NES", false, true, true),
    emu("snes9x", "Snes9x", "Super Nintendo", false, true, true),
    emu("bsnes", "bsnes", "Super Nintendo", false, true, true),
    emu("melonds", "melonDS", "DS", false, true, false),
    emu("azahar", "Azahar", "3DS", false, true, false),
    emu("citra", "Citra", "3DS", false, true, false),
    emu("lime3ds", "Lime3DS", "3DS", false, true, false),
    emu("mednafen", "Mednafen", "this console", false, true, true),
    emu("mame", "MAME", "arcade", false, true, true),
    emu("rpcs3", "RPCS3", "PlayStation 3", false, true, false),
    emu("xemu", "xemu", "Xbox", false, true, false),
    emu("xbased", "xbased", "Xbox", false, true, false), // Core 3.3.0
    emu("flycast", "Flycast", "Dreamcast", false, true, true),
    emu("redream", "Redream", "Dreamcast", false, true, true),
    emu("ryujinx", "Ryujinx", "Switch", false, false, false),
    emu("eden", "Eden", "Switch", false, false, false),
    emu("citron", "Citron", "Switch", false, false, false),
    emu("yuzu", "yuzu", "Switch", false, false, false),
    emu("cemu", "Cemu", "Wii U", false, false, false),
    emu("xenia", "Xenia", "Xbox 360", false, false, false),
    emu("vita3k", "Vita3K", "PS Vita", false, false, false),
    emu("shadps4", "shadPS4", "PlayStation 4", false, false, false),
];

/// A game Core launched through an emulator it doesn't know by name: the right stick still belongs to it, and every
/// shortcut says "not set" rather than guess a key.
pub const UNKNOWN: Emulator = emu("", "This emulator", "this emulator", false, true, true);

/// The emulator whose program this is (a path or a file name).
pub fn emulator_of(exe: &str) -> Option<&'static Emulator> {
    let file = exe.rsplit(['\\', '/']).next().unwrap_or(exe).to_ascii_lowercase();
    EMULATORS.iter().find(|emulator| file.starts_with(emulator.program))
}

/// Whether this program is an emulator Core knows (tests compare it with the page's list).
#[cfg_attr(not(test), allow(dead_code))]
pub fn is_emulator(exe: &str) -> bool { emulator_of(exe).is_some() }

// Virtual keys.
const F1: u16 = 0x70;
const fn f(n: u16) -> u16 { F1 + n - 1 }
const TAB: u16 = 0x09;
const SPACE: u16 = 0x20;
const BACKSPACE: u16 = 0x08;
const KEY_R: u16 = 0x52;
const KEY_C: u16 = 0x43;
const KEY_V: u16 = 0x56;
const KEY_Z: u16 = 0x5A;
const KEY_1: u16 = 0x31;
/// The key left of 1 on a US keyboard (`), VK_OEM_3.
const BACKQUOTE: u16 = 0xC0;

const fn tap(vk: u16) -> Way { Way::Tap { vk, mods: 0 } }
const fn shift(vk: u16) -> Way { Way::Tap { vk, mods: SHIFT } }
const fn ctrl(vk: u16) -> Way { Way::Tap { vk, mods: CTRL } }

/// Where Core's scheme is written (emulator_hotkeys.rs KEYS): the same keys in every emulator it covers.
fn scheme_way(emulator: &Emulator, action: EmuAction) -> Way {
    match action {
        EmuAction::Save => tap(f(2)),
        EmuAction::Load => tap(f(4)),
        // DuckStation's ToggleFastForward and PCSX2's ToggleTurbo are toggles; PPSSPP's Fast-forward and Dolphin's
        // "Disable Emulation Speed Limit" only work while their key is down.
        EmuAction::FastForward if matches!(emulator.program, "ppsspp" | "dolphin") => Way::Hold { vk: f(9) },
        EmuAction::FastForward => tap(f(9)),
        EmuAction::Rewind if !emulator.rewind => Way::Cannot,
        // PPSSPP's Rewind goes back one snapshot a press (one a second by default).
        EmuAction::Rewind if emulator.program == "ppsspp" => Way::Repeat { vk: f(3), every_ms: 900 },
        EmuAction::Rewind => Way::Hold { vk: f(3) },
    }
}

/// MAME asks for a slot after its save and load keys: Core uses slot 1.
const MAME_SAVE: &[(u16, u8)] = &[(0x76, SHIFT), (KEY_1, 0)];
const MAME_LOAD: &[(u16, u8)] = &[(0x76, 0), (KEY_1, 0)];

/// The emulator's own default keys, only where Core is sure of them (the same defaults emu_save.rs relies on, and each
/// emulator's own default hotkey list). Where every slot has its own key, Core uses slot 8, as save before close does,
/// so the slots the player uses by hand are left alone.
fn default_way(emulator: &Emulator, action: EmuAction) -> Way {
    use EmuAction::*;
    if !emulator.states && matches!(action, Save | Load) { return Way::Cannot; }
    if action == Rewind && !emulator.rewind { return Way::Cannot; }
    match (emulator.program, action) {
        // RetroArch's defaults: F2 save, F4 load, Space fast-forward on/off, R rewind while held.
        ("retroarch", Save) => tap(f(2)),
        ("retroarch", Load) => tap(f(4)),
        ("retroarch", FastForward) => tap(SPACE),
        ("retroarch", Rewind) => Way::Hold { vk: KEY_R },
        // DuckStation: F2 save and F1 load the selected slot.
        ("duckstation", Save) => tap(f(2)),
        ("duckstation", Load) => tap(f(1)),
        // PCSX2: F1 save, F3 load the current slot, Tab turbo on/off.
        ("pcsx2", Save) => tap(f(1)),
        ("pcsx2", Load) => tap(f(3)),
        ("pcsx2", FastForward) => tap(TAB),
        // PPSSPP: F2 save, F4 load.
        ("ppsspp", Save) => tap(f(2)),
        ("ppsspp", Load) => tap(f(4)),
        // Every slot has its own key (Shift+F8 saves slot 8, F8 loads it): Dolphin, mGBA, Mesen, Snes9x, melonDS.
        ("dolphin" | "mgba" | "mesen" | "snes9x" | "melonds", Save) => shift(f(8)),
        ("dolphin" | "mgba" | "mesen" | "snes9x" | "melonds", Load) => tap(f(8)),
        // Dolphin's Tab lifts the speed limit while it's held.
        ("dolphin", FastForward) => Way::Hold { vk: TAB },
        // mGBA: Shift+Tab turns fast-forward on and off; ` rewinds while held.
        ("mgba", FastForward) => shift(TAB),
        ("mgba", Rewind) => Way::Hold { vk: BACKQUOTE },
        // Mesen: Tab fast-forwards and Backspace rewinds while held.
        ("mesen", FastForward) => Way::Hold { vk: TAB },
        ("mesen", Rewind) => Way::Hold { vk: BACKSPACE },
        // melonDS: Tab fast-forwards while held.
        ("melonds", FastForward) => Way::Hold { vk: TAB },
        // Azahar and the Citra family: Ctrl+C saves to the oldest slot, Ctrl+V loads the newest, Ctrl+Z turns the speed
        // limit off and on.
        ("azahar" | "citra" | "lime3ds", Save) => ctrl(KEY_C),
        ("azahar" | "citra" | "lime3ds", Load) => ctrl(KEY_V),
        ("azahar" | "citra" | "lime3ds", FastForward) => ctrl(KEY_Z),
        // Mednafen: F5 saves and F7 loads the selected slot; ` fast-forwards and Backspace rewinds while held.
        ("mednafen", Save) => tap(f(5)),
        ("mednafen", Load) => tap(f(7)),
        ("mednafen", FastForward) => Way::Hold { vk: BACKQUOTE },
        ("mednafen", Rewind) => Way::Hold { vk: BACKSPACE },
        // MAME: Shift+F7 saves and F7 loads, each then asking for a slot.
        ("mame", Save) => Way::Seq(MAME_SAVE),
        ("mame", Load) => Way::Seq(MAME_LOAD),
        _ => Way::NotSet,
    }
}

/// How `action` reaches `emulator`. `scheme_written`: Core's scheme is on and written into this emulator's settings.
/// `retro_port`: RetroArch's command port answered.
pub fn way(emulator: &Emulator, action: EmuAction, scheme_written: bool, retro_port: bool) -> Way {
    if emulator.program == "retroarch" {
        if action == EmuAction::Rewind && !emulator.rewind { return Way::Cannot; }
        if retro_port {
            return match action {
                EmuAction::Save => Way::Retro { command: "SAVE_STATE", repeat: false },
                EmuAction::Load => Way::Retro { command: "LOAD_STATE", repeat: false },
                EmuAction::FastForward => Way::Retro { command: "FAST_FORWARD", repeat: false },
                EmuAction::Rewind => Way::Retro { command: "REWIND", repeat: true },
            };
        }
        return default_way(emulator, action);
    }
    if !emulator.states && matches!(action, EmuAction::Save | EmuAction::Load) { return Way::Cannot; }
    if emulator.scheme && scheme_written { scheme_way(emulator, action) } else { default_way(emulator, action) }
}

/// What the dial says about an action that can't run: "cannot" (the console has none) or "not-set" (Core doesn't know the
/// key here). None when it runs.
pub fn unavailable(way: Way, emulator: &Emulator, action: EmuAction) -> Option<&'static str> {
    match way {
        Way::Cannot if !emulator.states => Some("no-states"),
        Way::Cannot if action == EmuAction::Rewind => Some("no-rewind"),
        Way::Cannot => Some("cannot"),
        Way::NotSet => Some("not-set"),
        _ => None,
    }
}

/// For the log and the dial: the key or command, in words ("F2", "Shift+F8", "SAVE_STATE").
pub fn describe(way: Way) -> String {
    let key = |vk: u16| match vk {
        0x70..=0x87 => format!("F{}", vk - F1 + 1),
        TAB => "Tab".into(),
        SPACE => "Space".into(),
        BACKSPACE => "Backspace".into(),
        BACKQUOTE => "`".into(),
        0x30..=0x39 | 0x41..=0x5A => char::from(vk as u8).to_string(),
        other => format!("key 0x{other:02X}"),
    };
    let with = |vk: u16, mods: u8| format!("{}{}{}", if mods & CTRL != 0 { "Ctrl+" } else { "" }, if mods & SHIFT != 0 { "Shift+" } else { "" }, key(vk));
    match way {
        Way::Tap { vk, mods } => with(vk, mods),
        Way::Seq(keys) => keys.iter().map(|(vk, mods)| with(*vk, *mods)).collect::<Vec<_>>().join(", then "),
        Way::Hold { vk } => format!("{} held", key(vk)),
        Way::Repeat { vk, every_ms } => format!("{} every {every_ms} ms", key(vk)),
        Way::Retro { command, .. } => format!("RetroArch command {command}"),
        Way::Cannot => "none (it can't)".into(),
        Way::NotSet => "none (key not set)".into(),
    }
}

/// The slot a save or load uses, for the dial's second line: the fixed slot where Core picks one, else None (the
/// emulator's selected slot).
pub fn slot(way: Way) -> Option<&'static str> {
    match way {
        Way::Tap { vk: 0x77, .. } => Some("8"),
        Way::Seq(_) => Some("1"),
        Way::Tap { mods: CTRL, .. } => Some("newest"),
        _ => None,
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    fn by(program: &str) -> &'static Emulator { EMULATORS.iter().find(|e| e.program == program).unwrap() }

    #[test]
    fn knows_emulators_by_their_programs() {
        assert_eq!(emulator_of(r"C:\Emu\duckstation-qt-x64-ReleaseLTCG.exe").map(|e| e.name), Some("DuckStation"));
        assert_eq!(emulator_of("pcsx2-qt.exe").map(|e| e.name), Some("PCSX2"));
        assert_eq!(emulator_of("PPSSPPWindows64.exe").map(|e| e.name), Some("PPSSPP"));
        assert_eq!(emulator_of("Dolphin.exe").map(|e| e.name), Some("Dolphin"));
        assert_eq!(emulator_of("Cemu.exe").map(|e| e.name), Some("Cemu"));
        assert!(emulator_of("eldenring.exe").is_none());
        assert!(emulator_of("Cyberpunk2077.exe").is_none());
    }

    #[test]
    fn the_scheme_keys_win_where_written() {
        for program in ["duckstation", "pcsx2", "ppsspp", "dolphin"] {
            let e = by(program);
            assert_eq!(way(e, EmuAction::Save, true, false), Way::Tap { vk: 0x71, mods: 0 }, "{program} save");
            assert_eq!(way(e, EmuAction::Load, true, false), Way::Tap { vk: 0x73, mods: 0 }, "{program} load");
        }
        assert_eq!(way(by("duckstation"), EmuAction::FastForward, true, false), Way::Tap { vk: 0x78, mods: 0 });
        assert_eq!(way(by("pcsx2"), EmuAction::FastForward, true, false), Way::Tap { vk: 0x78, mods: 0 });
        // Held, not tapped: PPSSPP's Fast-forward and Dolphin's speed limit only work while the key is down.
        assert_eq!(way(by("ppsspp"), EmuAction::FastForward, true, false), Way::Hold { vk: 0x78 });
        assert_eq!(way(by("dolphin"), EmuAction::FastForward, true, false), Way::Hold { vk: 0x78 });
        assert_eq!(way(by("duckstation"), EmuAction::Rewind, true, false), Way::Hold { vk: 0x72 });
        assert!(matches!(way(by("ppsspp"), EmuAction::Rewind, true, false), Way::Repeat { vk: 0x72, .. }));
    }

    #[test]
    fn defaults_where_the_scheme_is_not_written() {
        assert_eq!(way(by("pcsx2"), EmuAction::Save, false, false), Way::Tap { vk: 0x70, mods: 0 });
        assert_eq!(way(by("pcsx2"), EmuAction::Load, false, false), Way::Tap { vk: 0x72, mods: 0 });
        assert_eq!(way(by("duckstation"), EmuAction::Load, false, false), Way::Tap { vk: 0x70, mods: 0 });
        assert_eq!(way(by("dolphin"), EmuAction::Save, false, false), Way::Tap { vk: 0x77, mods: SHIFT });
        assert_eq!(way(by("dolphin"), EmuAction::FastForward, false, false), Way::Hold { vk: 0x09 });
        assert_eq!(way(by("mgba"), EmuAction::Load, false, false), Way::Tap { vk: 0x77, mods: 0 });
        // Not certain of DuckStation's own fast-forward key: not set, never guessed.
        assert_eq!(way(by("duckstation"), EmuAction::FastForward, false, false), Way::NotSet);
    }

    #[test]
    fn emulators_beyond_the_scheme_have_their_own_keys() {
        // Every slot its own key: slot 8, as save before close uses.
        for program in ["mesen", "snes9x", "melonds", "mgba"] {
            assert_eq!(way(by(program), EmuAction::Save, false, false), Way::Tap { vk: 0x77, mods: SHIFT }, "{program} save");
            assert_eq!(way(by(program), EmuAction::Load, false, false), Way::Tap { vk: 0x77, mods: 0 }, "{program} load");
            assert_eq!(slot(way(by(program), EmuAction::Save, false, false)), Some("8"));
        }
        assert_eq!(way(by("mesen"), EmuAction::Rewind, false, false), Way::Hold { vk: 0x08 });
        assert_eq!(way(by("mgba"), EmuAction::FastForward, false, false), Way::Tap { vk: 0x09, mods: SHIFT });
        for program in ["azahar", "citra", "lime3ds"] {
            assert_eq!(way(by(program), EmuAction::Save, false, false), Way::Tap { vk: 0x43, mods: CTRL }, "{program}");
            assert_eq!(way(by(program), EmuAction::Load, false, false), Way::Tap { vk: 0x56, mods: CTRL }, "{program}");
        }
        assert_eq!(describe(way(by("azahar"), EmuAction::FastForward, false, false)), "Ctrl+Z");
        assert_eq!(describe(way(by("mame"), EmuAction::Save, false, false)), "Shift+F7, then 1");
        assert_eq!(describe(way(by("mame"), EmuAction::Load, false, false)), "F7, then 1");
        assert_eq!(way(by("mednafen"), EmuAction::Save, false, false), Way::Tap { vk: 0x74, mods: 0 });
        // Known emulators whose keys Core isn't sure of say so; the ones with no states at all say that instead.
        for program in ["rpcs3", "xemu", "xbased", "flycast", "redream", "bsnes"] {
            let e = by(program);
            assert_eq!(unavailable(way(e, EmuAction::Save, false, false), e, EmuAction::Save), Some("not-set"), "{program}");
        }
        for program in ["cemu", "xenia", "vita3k", "ryujinx", "eden", "citron", "yuzu", "shadps4"] {
            let e = by(program);
            assert_eq!(unavailable(way(e, EmuAction::Save, false, false), e, EmuAction::Save), Some("no-states"), "{program}");
        }
        let unknown = &UNKNOWN;
        assert_eq!(unavailable(way(unknown, EmuAction::Load, false, false), unknown, EmuAction::Load), Some("not-set"));
    }

    #[test]
    fn every_emulator_the_page_names_is_known_here() {
        // The controls worker's frontGame regex (src/eternal/controls/shortcuts.ts) names these by program.
        for exe in ["retroarch.exe", "duckstation-qt.exe", "pcsx2-qt.exe", "PPSSPPWindows64.exe", "Dolphin.exe", "Cemu.exe",
            "Ryujinx.exe", "yuzu.exe", "eden.exe", "citron.exe", "rpcs3.exe", "xemu.exe", "xbased.exe", "xenia_canary.exe", "azahar.exe",
            "melonDS.exe", "mGBA.exe", "Mesen.exe", "snes9x-x64.exe", "flycast.exe", "Vita3K.exe", "shadPS4.exe"] {
            assert!(is_emulator(exe), "{exe}");
        }
    }

    #[test]
    fn what_cannot_be_done_says_why() {
        let ps2 = by("pcsx2");
        let rewind = way(ps2, EmuAction::Rewind, true, false);
        assert_eq!(rewind, Way::Cannot);
        assert_eq!(unavailable(rewind, ps2, EmuAction::Rewind), Some("no-rewind"));
        let cemu = by("cemu");
        let save = way(cemu, EmuAction::Save, false, false);
        assert_eq!(unavailable(save, cemu, EmuAction::Save), Some("no-states"));
        let duck = by("duckstation");
        assert_eq!(unavailable(way(duck, EmuAction::Save, true, false), duck, EmuAction::Save), None);
        assert_eq!(unavailable(way(by("rpcs3"), EmuAction::Save, false, false), by("rpcs3"), EmuAction::Save), Some("not-set"));
    }

    #[test]
    fn retroarch_uses_its_port_when_it_answers() {
        let ra = by("retroarch");
        assert_eq!(way(ra, EmuAction::Save, true, true), Way::Retro { command: "SAVE_STATE", repeat: false });
        assert_eq!(way(ra, EmuAction::Rewind, true, true), Way::Retro { command: "REWIND", repeat: true });
        assert_eq!(way(ra, EmuAction::Save, true, false), Way::Tap { vk: 0x71, mods: 0 });
        assert_eq!(describe(way(ra, EmuAction::FastForward, false, false)), "Space");
    }

    #[test]
    fn ids_round_trip() {
        for id in ["emu.save", "emu.load", "emu.ffToggle", "emu.rewind"] {
            assert_eq!(EmuAction::from_id(id).map(EmuAction::id), Some(id));
        }
        assert!(EmuAction::from_id("pc.fps").is_none());
    }
}
