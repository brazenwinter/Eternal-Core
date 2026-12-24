// Core 3.1.0, emulation items 7, 19 and 21 (Vonn's emulation review and the Core Mark III plan, signed off 23 Dec 2026): the
// rules behind Emulation graphics' Core rows, kept pure so node's tests can run them. The launch reads the same settings
// (aster.eternal.picture) in src-tauri/src/eternal/picture.rs and enforces the black frames table there.

/** One scope's choices; a missing value follows the wider scope (a game over its emulator profile over all consoles). */
export type PictureChoice = { tuned?: boolean; look?: boolean; blackFrames?: boolean };
export type HardcorePick = "blackFrames" | "hardcore";
export type PictureSettings = {
  all?: PictureChoice;
  profiles?: Record<string, PictureChoice>;
  games?: Record<string, PictureChoice>;
  /** 3.1.0 (board M31Graphics): one console's own picture (console id → choices), between a game's and its emulator profile's. */
  consoles?: Record<string, PictureChoice>;
  /** Run-ahead, one switch per console (console id → on). */
  runAhead?: Record<string, boolean>;
  /** The PS2 and PS3 black frames rows for all their games, trials ("ps2", "ps3"). */
  trial?: Record<string, boolean>;
  /** With hardcore on in a RetroArch game, which one he wants (game id → pick). */
  hardcorePick?: Record<string, HardcorePick>;
  /** The one-line warning about flashing has been shown. */
  flashWarned?: boolean;
};
export type PictureKey = keyof PictureChoice;
export type PictureScope = { profile?: string; game?: string; console?: string | null };

/** Made for this TV and the console look start on (off one press away); black frames start off everywhere. */
export const PICTURE_DEFAULTS: Required<PictureChoice> = { tuned: true, look: true, blackFrames: false };
export const TRIAL_CONSOLES = ["ps2", "ps3"] as const;
export const isTrialConsole = (console?: string | null) => !!console && (TRIAL_CONSOLES as readonly string[]).includes(console);

/** Run-ahead: SNES and older only (it costs speed), each with its own switch and where it starts. */
export const RUN_AHEAD_CONSOLES: readonly { id: string; name: string; on: boolean }[] = [
  { id: "nes", name: "NES", on: true },
  { id: "fds", name: "Famicom Disk System", on: false },
  { id: "snes", name: "SNES", on: true },
  { id: "master-system", name: "Master System", on: true },
  { id: "mega-drive", name: "Genesis", on: true },
  { id: "gb", name: "Game Boy", on: true },
  { id: "gbc", name: "Game Boy Color", on: true },
];

/** The value one scope shows without its own choice: what it would follow. */
/** 3.1.0 (M31Graphics): a console's own page, without a game or a profile. */
const consoleOnly = (scope: PictureScope) => !scope.game && !scope.profile && !!scope.console;

export function inheritedValue(p: PictureSettings, key: PictureKey, scope: PictureScope): boolean {
  const machine = scope.console ? p.consoles?.[scope.console]?.[key] : undefined;
  if (key === "blackFrames") {
    // Black frames are set for all consoles, one console or one game; PS2 and PS3 follow their own trial row instead.
    if (consoleOnly(scope)) return isTrialConsole(scope.console) ? p.trial?.[scope.console!] ?? false : p.all?.blackFrames ?? PICTURE_DEFAULTS.blackFrames;
    if (!scope.game) return PICTURE_DEFAULTS.blackFrames;
    if (machine !== undefined) return machine;
    if (isTrialConsole(scope.console)) return p.trial?.[scope.console!] ?? false;
    return p.all?.blackFrames ?? PICTURE_DEFAULTS.blackFrames;
  }
  if (scope.game) return machine ?? (scope.profile ? p.profiles?.[scope.profile]?.[key] : undefined) ?? p.all?.[key] ?? PICTURE_DEFAULTS[key];
  if (scope.profile || consoleOnly(scope)) return p.all?.[key] ?? PICTURE_DEFAULTS[key];
  return PICTURE_DEFAULTS[key];
}

/** This scope's own choice, if it made one. */
export function ownValue(p: PictureSettings, key: PictureKey, scope: PictureScope): boolean | undefined {
  if (scope.game) return p.games?.[scope.game]?.[key];
  if (scope.profile) return key === "blackFrames" ? undefined : p.profiles?.[scope.profile]?.[key];
  if (consoleOnly(scope)) return p.consoles?.[scope.console!]?.[key];
  return p.all?.[key];
}

/** What the row shows: the game's own choice wins, then its profile's, then all consoles'. */
export const effectiveValue = (p: PictureSettings, key: PictureKey, scope: PictureScope) =>
  ownValue(p, key, scope) ?? inheritedValue(p, key, scope);

/** A press on the row: the other value, kept only while it differs from what the scope would follow, so flipping back
 *  puts the scope back to following. */
export function toggled(p: PictureSettings, key: PictureKey, scope: PictureScope): PictureSettings {
  const next = !effectiveValue(p, key, scope);
  const value = next === inheritedValue(p, key, scope) ? undefined : next;
  const write = (choice: PictureChoice | undefined): PictureChoice | undefined => {
    const out: PictureChoice = { ...choice };
    if (value === undefined) delete out[key]; else out[key] = value;
    return Object.keys(out).length ? out : undefined;
  };
  const keyed = (map: Record<string, PictureChoice> | undefined, id: string) => {
    const out = { ...map };
    const choice = write(map?.[id]);
    if (choice) out[id] = choice; else delete out[id];
    return out;
  };
  if (scope.game) return { ...p, games: keyed(p.games, scope.game) };
  if (scope.profile) return { ...p, profiles: keyed(p.profiles, scope.profile) };
  if (consoleOnly(scope)) return { ...p, consoles: keyed(p.consoles, scope.console!) };
  const all = write(p.all);
  const out = { ...p };
  if (all) out.all = all; else delete out.all;
  return out;
}

/** The trial row for PS2 or PS3 (all their games). */
export const trialOn = (p: PictureSettings, console: string) => p.trial?.[console] ?? false;
export const withTrial = (p: PictureSettings, console: string, on: boolean): PictureSettings =>
  ({ ...p, trial: { ...p.trial, [console]: on } });

export function runAheadOn(p: PictureSettings, console: string): boolean {
  return p.runAhead?.[console] ?? RUN_AHEAD_CONSOLES.find((entry) => entry.id === console)?.on ?? false;
}
export const withRunAhead = (p: PictureSettings, console: string, on: boolean): PictureSettings =>
  ({ ...p, runAhead: { ...p.runAhead, [console]: on } });

export function withPick(p: PictureSettings, game: string, pick: HardcorePick | null): PictureSettings {
  const picks = { ...p.hardcorePick };
  if (pick) picks[game] = pick; else delete picks[game];
  return { ...p, hardcorePick: picks };
}

/** Turning black frames on somewhere for the first time shows the flashing warning once. */
export function blackFramesTurnedOn(before: PictureSettings, after: PictureSettings): boolean {
  const any = (p: PictureSettings) => !!p.all?.blackFrames || Object.values(p.games ?? {}).some((choice) => choice.blackFrames)
    || Object.values(p.consoles ?? {}).some((choice) => choice.blackFrames)
    || Object.values(p.trial ?? {}).some(Boolean);
  return !any(before) && any(after);
}

/** Why black frames are off for a game, as Rust reports it (picture.rs `Why`). */
export type BlackFramesWhy = "notWanted" | "otherEmulator" | "needsAddOn" | "needsVulkan" | "streaming" | "frameGeneration"
  | "fiftyHz" | "no120" | "hardcorePick" | "hardcoreChosen";

/** The row's line for each reason (plain; the row stays off and says why). */
export function whyText(why: BlackFramesWhy, emulator?: string | null): string {
  switch (why) {
    case "notWanted": return "Off";
    case "otherEmulator": return "This emulator has no black frames";
    case "needsAddOn": return "Needs the BFI Presenter add-on on this PC. Core doesn't download it";
    case "needsVulkan": return emulator === "rpcs3" ? "Works only while RPCS3 draws with Vulkan" : "Set PCSX2's renderer to Vulkan first";
    case "streaming": return "Off while this PC streams to a handheld";
    case "frameGeneration": return "Off while Lossless Scaling makes frames for this game. Only one can be on";
    case "fiftyHz": return "A 50 Hz game: 50 doesn't divide into 120, so they stay off";
    case "no120": return "Your screen doesn't offer 120 Hz, so they stay off";
    case "hardcorePick": return "Hardcore is on for this game. Pick one below";
    case "hardcoreChosen": return "Off: you picked hardcore for this game";
  }
}

/** Made for this TV's line for a game: the scale and roughly what it reaches. */
export function tunedText(tuned: { scale: number; height: number } | null | undefined): string {
  if (!tuned) return "Nothing to scale for this console: whole-number steps on screen";
  const reach = tuned.height >= 2160 ? "4K" : tuned.height >= 1440 ? "1440p" : tuned.height >= 1080 ? "1080p" : `${tuned.height} lines`;
  return `${tuned.scale}× here, about ${reach}`;
}

export const FLASH_WARNING = "Heads up: black frames make the screen flicker 60 times a second. If your eyes tire, switch them off here";
