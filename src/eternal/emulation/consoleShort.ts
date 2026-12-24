// Core 2.4.0 (2.3.0 tour, "Tabs should follow the same style as Orbit and Library", board T23Emulation): Emulation's tabs
// show each console's square badge, and the tab you're on unfolds its short name ("DS"), as Orbit and the Library do,
// instead of a strip of greyed wide wordmarks. Pure.
const SHORT: Record<string, string> = {
  nes: "NES", fds: "Disk System", snes: "SNES", n64: "N64", gc: "GameCube", wii: "Wii", wiiu: "Wii U",
  gb: "Game Boy", gbc: "Game Boy Color", gba: "GBA", nds: "DS", "3ds": "3DS", switch: "Switch",
  ps1: "PlayStation", ps2: "PS2", ps3: "PS3", ps4: "PS4", psp: "PSP", vita: "Vita",
  "master-system": "Master System", "mega-drive": "Mega Drive", saturn: "Saturn", dreamcast: "Dreamcast",
  xbox: "Xbox", xbox360: "Xbox 360", arcade: "Arcade",
};

/** The console's name as the tab shows it: short and plain ("DS", "PS2"), the full name for one Core doesn't know. */
export const consoleShortName = (consoleId: string, fullName: string) => SHORT[consoleId] ?? fullName;

// Core 3.2.0 (tour E2): a console page's title is the catalog's own name (src-tauri/src/emulation_catalog.rs, which the
// readiness answer carries as `name`), not Aster's long name with its maker cut off ("Entertainment System", "64").
// This copy is the fallback until readiness has answered; emulationCatalog's names win when they differ.
const CATALOG: Record<string, string> = {
  nes: "Nintendo Entertainment System", fds: "Famicom Disk System", snes: "Super Nintendo", n64: "Nintendo 64",
  gc: "Nintendo GameCube", wii: "Wii", wiiu: "Wii U", gb: "Game Boy", gbc: "Game Boy Color", gba: "Game Boy Advance",
  nds: "Nintendo DS", "3ds": "Nintendo 3DS", switch: "Nintendo Switch",
  ps1: "PlayStation", ps2: "PlayStation 2", ps3: "PlayStation 3", psp: "PlayStation Portable", vita: "PlayStation Vita", ps4: "PlayStation 4",
  "master-system": "Master System", "mega-drive": "Mega Drive", saturn: "Sega Saturn", dreamcast: "Dreamcast",
  xbox: "Xbox", xbox360: "Xbox 360", arcade: "Arcade",
};

/** The console page's title: readiness's catalog name when it has answered, else the same name from this copy, else
 *  the name Aster gives it (whole, never cut). */
export function consoleTitle(consoleId: string, readinessName: string | null | undefined, asterName: string): string {
  const named = readinessName?.trim();
  return named || CATALOG[consoleId] || asterName;
}
