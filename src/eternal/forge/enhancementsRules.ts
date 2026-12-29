// Core 3.1.0 (3.0.0 tour R2, "Enhancements page shows nothing across all apps"): Forge's emulator row (texture pack, codes
// and patches) only opens when there is something in it. Aster finds codes, patches and packs only for the emulators it
// set up itself; for his own installs every game comes back empty, and the panel used to open blank. Pure, so the tests can
// run it.
//
// Core 3.3.0 (3.2.0 tour F1, F2, "still says the emulator isn't set up after adding them all"): one sentence covered six
// reasons, all decided from the texture answer, which knows five emulators. Rust now says why (emulation_textures.rs `Why`),
// and the row says that reason in plain words: the game still plays from another copy (with a button to move it to Core's),
// the emulator has no packs in Core, a launch option, the folder, OneDrive, or an ID Core couldn't read from the file. On a
// game that has something, the line counts it ("No texture pack yet · 2 codes").

import { CHECKED, emulatorLabel } from "../emulation/coreSetupRules.ts";

export type TextureAnswer = {
  state: string;
  serial?: string;
  /** Rust's reason for an unsupported game (no-profile, no-packs, not-cores-copy, arguments, folder, one-drive). */
  reason?: string;
  /** The saved emulator's preset. */
  emulator?: string;
  /** The saved emulator's id. */
  profile?: string;
  /** Whether that emulator is Core's own copy. */
  coresCopy?: boolean;
  /** The game file's type when its ID couldn't be read. */
  fileType?: string;
};

export type EnhancementsAnswer = {
  improvements?: { gecko: unknown[]; addGecko: boolean; patches: unknown[]; edenStatus?: string } | null;
  texture?: TextureAnswer | null;
  /** Either read failed: the error, as text. */
  error?: string;
};

export type EnhancementsState = "checking" | "some" | "none" | "unsupported" | "unidentified" | "error";

const hasPack = (texture: EnhancementsAnswer["texture"]) => !!texture && ["available", "installed", "own"].includes(texture.state);

/** What the row shows: still checking, something to open, nothing, an emulator with nothing here (and why), an ID Core
 *  couldn't read, or an error. */
export function enhancementsState(answer: EnhancementsAnswer | null | undefined): EnhancementsState {
  if (!answer) return "checking";
  const improvements = answer.improvements;
  if ((improvements && (improvements.gecko.length || improvements.addGecko || improvements.patches.length || improvements.edenStatus)) || hasPack(answer.texture)) return "some";
  if (answer.error) return "error";
  if (answer.texture?.state === "unsupported") return "unsupported";
  if (answer.texture?.state === "unidentified") return "unidentified";
  return "none";
}

/** Emulators Core has no codes, patches or packs for at all, whichever copy. */
const NOTHING_IN_CORE = new Set(["mednafen", "mame", "shadps4", "melonds"]);

/** Whether Forge offers "Move to Core's copy" on the row: the game plays from a copy of an emulator Core has its own of. */
export function offersMove(answer: EnhancementsAnswer | null | undefined): boolean {
  const texture = answer?.texture;
  if (!texture || enhancementsState(answer) !== "unsupported") return false;
  return !!texture.profile && texture.coresCopy === false && !!texture.emulator && CHECKED.has(texture.emulator) && texture.reason !== "no-profile";
}

/** Core 3.5.0 (his 3.4.0 tour item 29, "still not finding texture pack codes and patches"): for some consoles Core has no
 *  source at all, for others it couldn't read the game file, and both said "nothing found". Where Core looks, per console
 *  (the tour review's table): codes and patches, texture packs. A console that isn't listed has no source yet. */
export const CONSOLE_SOURCES: Readonly<Record<string, { codes: boolean; packs: boolean }>> = {
  nes: { codes: true, packs: false }, snes: { codes: true, packs: false }, gb: { codes: true, packs: false }, gbc: { codes: true, packs: false },
  gba: { codes: true, packs: false }, n64: { codes: true, packs: false }, "master-system": { codes: true, packs: false },
  "mega-drive": { codes: true, packs: false }, fds: { codes: true, packs: false },
  gc: { codes: true, packs: true }, wii: { codes: true, packs: true }, wiiu: { codes: true, packs: false }, "3ds": { codes: true, packs: true },
  switch: { codes: true, packs: false }, ps1: { codes: true, packs: true }, ps2: { codes: true, packs: true }, ps3: { codes: true, packs: false },
  psp: { codes: true, packs: true }, xbox: { codes: true, packs: false }, xbox360: { codes: true, packs: false }, dreamcast: { codes: true, packs: false },
};

/** Which of the three it is when nothing shows: found nothing, can't read this file, or no source yet. */
export type NothingKind = "found-nothing" | "unreadable" | "no-source";
export function nothingKind(answer: EnhancementsAnswer, console?: string | null): NothingKind | null {
  const state = enhancementsState(answer);
  if (state === "unidentified") return "unreadable";
  if (state === "none" || (state === "unsupported" && answer.texture?.reason === "no-packs")) {
    return console && !CONSOLE_SOURCES[console] ? "no-source" : "found-nothing";
  }
  return null;
}

/** The row's one line, in his words: the real reason, or what there is. Each is plain and short. Core 3.5.0 (tour 29):
 *  with the console known, "nothing" says which of the three it is. */
export function enhancementsWhy(answer: EnhancementsAnswer, console?: string | null, consoleName?: string): string {
  const state = enhancementsState(answer);
  const texture = answer.texture;
  const name = texture?.emulator ? emulatorLabel(texture.emulator) : "This emulator";
  if (state === "some") return countsLine(answer);
  const kind = nothingKind(answer, console);
  if (kind === "no-source") return `No source yet: Core doesn't have codes, patches or texture packs for ${consoleName || "this console"} games.`;
  if (state === "none") {
    const sources = console ? CONSOLE_SOURCES[console] : undefined;
    if (sources && !sources.packs) return `Found nothing: no codes or patches turned up for this game, and ${consoleName || "this console"} has no texture packs in Core yet.`;
    return "Found nothing: no texture pack yet, and no codes or patches for this game.";
  }
  if (state === "unidentified") {
    const kind = texture?.fileType ? ` (a .${texture.fileType} file)` : "";
    return `Can't read this file${kind}: Core couldn't find the game's ID in it, so packs and codes can't be matched to it.`;
  }
  if (state !== "unsupported") return "";
  const reason = texture?.reason;
  if (reason === "no-profile") return "No emulator in Core plays this game yet, so there's nothing to change here.";
  if (texture?.coresCopy === false && texture.emulator && !NOTHING_IN_CORE.has(texture.emulator)) {
    return offersMove(answer)
      ? `This game still plays from your old ${name}, not Core's copy. Codes and packs come with Core's copy: A moves it.`
      : `This game still plays from your old ${name}, not Core's copy, so Core can't add codes or packs.`;
  }
  if (reason === "no-packs") {
    return texture?.emulator && NOTHING_IN_CORE.has(texture.emulator) ? `${name} games have no codes or packs in Core yet.`
      : `${name} has no texture packs in Core, and no codes or patches turned up for this game.`;
  }
  if (reason === "not-cores-copy") return `Core's ${name} isn't fully set up, so packs can't go in. Setting the console up again fixes it.`;
  if (reason === "arguments") return `A launch option for this game sends ${name} to another folder, so packs can't go in here.`;
  if (reason === "folder") return `Core couldn't find ${name}'s own folder, so packs can't go in.`;
  if (reason === "one-drive") return `${name} keeps its textures in OneDrive, and Core never writes there.`;
  return `${name} has no codes or packs for this game in Core.`;
}

/** "No texture pack yet · 2 codes · 1 patch" for a game that has something. */
export function countsLine(answer: EnhancementsAnswer): string {
  const texture = answer.texture;
  const improvements = answer.improvements;
  const parts: string[] = [];
  if (texture) {
    if (texture.state === "installed" || texture.state === "own") parts.push("Texture pack installed");
    else if (texture.state === "available") parts.push("Texture pack ready to add");
    else if (texture.state === "none") parts.push("No texture pack yet");
  }
  const codes = improvements?.gecko.length ?? 0;
  const patches = improvements?.patches.length ?? 0;
  if (codes) parts.push(codes === 1 ? "1 code" : `${codes} codes`);
  if (patches) parts.push(patches === 1 ? "1 patch" : `${patches} patches`);
  if (!codes && improvements?.addGecko) parts.push("Add your own codes");
  return parts.join(" · ") || "The emulator's own: texture packs, codes and patches";
}

/** The log line ("[core:forge] …"): what was found for the game, and why there is nothing when there is nothing. Names the
 *  emulator, the reason, the ID read (or that it couldn't be read, with the file type), never a path. */
export function enhancementsLine(game: string, answer: EnhancementsAnswer): string {
  const state = enhancementsState(answer);
  const improvements = answer.improvements;
  const texture = answer.texture;
  const counts = improvements ? `${improvements.gecko.length} codes, ${improvements.patches.length} patches${improvements.edenStatus ? `, Eden ${improvements.edenStatus}` : ""}` : "codes and patches unread";
  const facts = [
    texture?.emulator ? `emulator ${texture.emulator}${texture.coresCopy === false ? " (not Core's copy)" : texture.coresCopy ? " (Core's copy)" : ""}` : "",
    texture?.serial ? `id ${texture.serial}` : state === "unidentified" ? `id unread${texture?.fileType ? ` from .${texture.fileType}` : ""}` : "",
    texture?.reason ? `reason ${texture.reason}` : "",
  ].filter(Boolean).join(", ");
  const why = state === "error" ? `; ${answer.error}` : state === "some" ? "" : `; ${enhancementsWhy(answer)}`;
  return `enhancements for ${game}: ${state}, ${counts}, textures ${texture?.state ?? "unread"}${facts ? `, ${facts}` : ""}${why}`;
}
