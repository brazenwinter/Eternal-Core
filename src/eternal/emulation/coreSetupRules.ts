// Core 3.2.0 (his 3.1.0 tour, E3 to E5, board Tour31Cores): the pure rules of "Core sets up every emulator itself". No
// imports but the console names, so node's tests read them as they are (coreSetup.test.mjs).
// - Which of Core's own checked copies plays a console (E4: Xenia Canary for Xbox 360, RetroArch's N64 core).
// - Which consoles a saved emulator plays, and which saved emulators aren't Core's own (the Move from EmuDeck rows).
// - The words: "Set up Super Nintendo", "RetroArch · snes9x core", "GameCube and Wii".
import { consoleShortName } from "./consoleShort.ts";

/** The emulators Core installs from its own pinned, checksummed packages (src-tauri/src/emulator_portable.rs). */
export const CHECKED = new Set(["flycast", "xbased", "xemu", "ppsspp", "xenia", "pcsx2", "rpcs3", "retroarch", "dolphin", "cemu", "azahar", "eden",
  "vita3k", "duckstation", "mednafen", "shadps4", "mame",
  "mgba", "mesen", "melonds"]); // Core 3.3.0: Aster 1.2 has a checked package for these three too

/** RetroArch's core for each console it plays, from Core's checked cores pack (emulator_portable.rs RETROARCH_PLATFORMS). */
export const RETROARCH_CORES: Record<string, { core: string; extensions: string[] }> = {
  nes: { core: "fceumm_libretro.dll", extensions: ["nes", "unif", "unf"] },
  fds: { core: "fceumm_libretro.dll", extensions: ["fds"] },
  snes: { core: "snes9x_libretro.dll", extensions: ["sfc", "smc", "swc", "fig"] },
  gb: { core: "mgba_libretro.dll", extensions: ["gb"] },
  gbc: { core: "mgba_libretro.dll", extensions: ["gbc"] },
  gba: { core: "mgba_libretro.dll", extensions: ["gba", "zip", "7z"] },
  n64: { core: "mupen64plus_next_libretro.dll", extensions: ["n64", "v64", "z64"] },
  nds: { core: "melondsds_libretro.dll", extensions: ["nds"] },
  "master-system": { core: "genesis_plus_gx_libretro.dll", extensions: ["sms"] },
  "mega-drive": { core: "genesis_plus_gx_libretro.dll", extensions: ["gen", "mdx", "md", "smd", "bin"] },
  // Core 3.3.0: the consoles Aster 1.1 added.
  "sega-cd": { core: "genesis_plus_gx_libretro.dll", extensions: ["chd", "cue"] },
  fbneo: { core: "fbneo_libretro.dll", extensions: ["zip", "7z"] },
  dos: { core: "dosbox_pure_libretro.dll", extensions: ["dosz", "zip"] },
  scummvm: { core: "scummvm_libretro.dll", extensions: ["scummvm"] },
};

/** The consoles each stand-alone emulator plays (the catalog's defaults and alternatives). */
const PLAYS: Record<string, string[]> = {
  dolphin: ["gc", "wii"], cemu: ["wiiu"], azahar: ["3ds"], eden: ["switch"], mednafen: ["ps1", "saturn"], duckstation: ["ps1"],
  pcsx2: ["ps2"], rpcs3: ["ps3"], ppsspp: ["psp"], vita3k: ["vita"], shadps4: ["ps4"], flycast: ["dreamcast"], xbased: ["xbox"], xemu: ["xbox"],
  xenia: ["xbox360"], mame: ["arcade"], melonds: ["nds"], mgba: ["gb", "gbc", "gba"], mesen: ["nes", "fds", "snes"], snes9x: ["snes"],
  mupen64plus: ["n64"],
};

/** The installer's name for the console's usual emulator (tour E4), as readiness.rs answers it. */
export function installerPreset(preset: string): string {
  return preset === "xenia-canary" ? "xenia" : preset === "mupen64plus" ? "retroarch" : preset;
}

export type CoreTarget = { preset: string; core: string | null };

/** The copy Core sets a console up with: RetroArch with its core where Core's pack has one and readiness asks for RetroArch
 *  (or for nothing in particular), else readiness's emulator. Null when Core has no checked copy of it. */
export function coreTargetFor(console: string, emulator: string | null | undefined): CoreTarget | null {
  const preset = emulator ? installerPreset(emulator) : RETROARCH_CORES[console] ? "retroarch" : null;
  if (!preset || !CHECKED.has(preset)) return null;
  if (preset === "retroarch") {
    const core = RETROARCH_CORES[console]?.core;
    return core ? { preset, core } : null;
  }
  return { preset, core: null };
}

/** Core 3.3.0: which of `consoles` Core's RetroArch pack plays but the copy that's here has no core for yet. */
export function missingCores(preset: string, consoles: readonly string[], cores: Readonly<Record<string, string>>): string[] {
  return preset === "retroarch" ? consoles.filter((console) => !!RETROARCH_CORES[console] && !cores[console]) : [];
}

export type ProfileLike = { id: string; name: string; preset: string; executable: string; arguments: string[]; platform?: string };

/** A RetroArch profile's core file, lower case ("snes9x_libretro.dll"), from its `-L` argument. */
export function coreFile(args: readonly string[]): string | null {
  for (let i = args.length - 1; i >= 0; i--) {
    const arg = args[i];
    const value = arg === "-L" || arg === "--libretro" ? args[i + 1] : arg.startsWith("--libretro=") ? arg.slice(11) : arg.startsWith("-L") && arg.length > 2 ? arg.slice(2) : null;
    if (value && !value.includes("{rom")) return value.split(/[\\/]/).pop()?.toLowerCase() ?? null;
  }
  return null;
}

/** The consoles a saved emulator plays: the one chosen for it, else what its core or the emulator plays. */
export function consolesOf(profile: ProfileLike): string[] {
  if (profile.platform) return [profile.platform];
  if (profile.preset === "retroarch") {
    const file = coreFile(profile.arguments);
    return file ? Object.entries(RETROARCH_CORES).filter(([, entry]) => entry.core === file).map(([id]) => id) : [];
  }
  return PLAYS[profile.preset] ?? [];
}

/** A path compared the way Windows does: case and slashes aside. */
export const samePath = (a: string, b: string) => a.replace(/\//g, "\\").toLowerCase() === b.replace(/\//g, "\\").toLowerCase();

/** Core 3.3.0: the programs of these saved emulators, each once. */
export function distinctPrograms(profiles: readonly { executable: string }[]): string[] {
  return profiles.map((profile) => profile.executable).filter((path, index, all) => all.findIndex((other) => samePath(other, path)) === index);
}

/** Whether a saved emulator is Core's own copy (its program is Core's copy's program). */
export function isCoresOwn(profile: ProfileLike, coreExecutables: Readonly<Record<string, string>>): boolean {
  const own = coreExecutables[profile.preset];
  return !!own && samePath(own, profile.executable);
}

export type MoveRow = {
  profileId: string; preset: string; consoles: string[];
  /** Core has a checked copy of this emulator. */
  checked: boolean;
};

/** The Move from EmuDeck rows: each saved emulator that isn't Core's own and plays a console worth showing (one with games
 *  here or on RomM, when that list is known), in the order he saved them. */
export function moveRows(profiles: readonly ProfileLike[], coreExecutables: Readonly<Record<string, string>>, known?: readonly string[] | null): MoveRow[] {
  const shown = known?.length ? new Set(known) : null;
  return profiles.filter((profile) => profile.executable && profile.preset !== "custom" && !isCoresOwn(profile, coreExecutables)).flatMap((profile) => {
    const consoles = consolesOf(profile).filter((id) => !shown || shown.has(id));
    if (!consoles.length) return [];
    // N1334: a RetroArch console Core's pack has no core for can't move; it shows why instead of failing at the last step.
    return [{ profileId: profile.id, preset: profile.preset, consoles,
      checked: CHECKED.has(profile.preset) && (profile.preset !== "retroarch" || !!RETROARCH_CORES[consoles[0] ?? ""]) }];
  });
}

const NAMES: Record<string, string> = { snes: "Super Nintendo", n64: "Nintendo 64", ps1: "PlayStation", ps2: "PlayStation 2", ps3: "PlayStation 3",
  ps4: "PlayStation 4", gba: "GBA", nds: "DS" };
/** A console's name on the move screen ("Super Nintendo", "GameCube", "Game Boy"). */
export const moveName = (console: string) => NAMES[console] ?? consoleShortName(console, console);

/** "GameCube and Wii", "Game Boy, GBA and DS". */
export function groupName(consoles: readonly string[]): string {
  const names = consoles.map(moveName);
  if (names.length <= 1) return names[0] ?? "";
  return `${names.slice(0, -1).join(", ")} and ${names[names.length - 1]}`;
}

/** Core 3.3.0: emulators whose saves are beside the games, so a move leaves them where they are (emu_own_saves.rs). */
export const SAVES_BESIDE_GAMES = new Set(["mgba", "melonds"]);

const LABELS: Record<string, string> = { retroarch: "RetroArch", dolphin: "Dolphin", pcsx2: "PCSX2", xenia: "Xenia Canary", cemu: "Cemu", azahar: "Azahar",
  eden: "Eden", ppsspp: "PPSSPP", rpcs3: "RPCS3", vita3k: "Vita3K", duckstation: "DuckStation", mednafen: "Mednafen", shadps4: "shadPS4", mame: "MAME",
  flycast: "Flycast", xbased: "xbased", xemu: "xemu", melonds: "melonDS", mgba: "mGBA", mesen: "Mesen", snes9x: "Snes9x", mupen64plus: "Mupen64Plus" };
export const emulatorLabel = (preset: string) => LABELS[preset] ?? preset;

/** The emulator line under a console: "RetroArch · snes9x core", "Dolphin". */
export function emulatorLine(preset: string, core: string | null): string {
  if (preset === "retroarch" && core) return `RetroArch · ${core.replace(/_libretro\.dll$/i, "")} core`;
  return emulatorLabel(preset);
}

/** The console page's side line beside "Set up <console>" (board Tour31Cores): no core names. */
export function setupLine(state: string, emulator: string | null, checked: boolean): string {
  if (state === "core") return "Its emulator core is missing. One press installs Core's checked copy.";
  if (state === "emulator") return checked && emulator ? `No emulator yet. One press installs Core's checked copy of ${emulatorLabel(installerPreset(emulator))}.`
    : "No emulator yet. Settings › Emulation has the ways to add one.";
  return "";
}
