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
