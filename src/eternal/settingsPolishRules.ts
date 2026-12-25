// Core 2.4.0 (2.3.0 tour, "Pages you left blank": Settings): what Settings shows beside its categories, as data
// (settingsPolish.tsx draws it; settingsPolishRules.test.mjs checks it covers every category). What the settings do is
// unchanged. Leaf file: no imports.

/** One line under each category's name: what's in it, in a few words. */
export const CATEGORY_LINES: Record<string, string> = {
  appearance: "Look, Home and the stars",
  video: "Display, HDR and the TV",
  audio: "Output, levels and sounds",
  devices: "Pads and their drivers", // 3.3.0: Aster mode only, Core has Controllers
  library: "Stores, folders and tabs",
  accounts: "Signed-in services",
  gaming: "Start-up and Steam",
  streaming: "Services and this PC as a host",
  controllers: "Pads, prompts and shortcuts",
  center: "Widgets and quick settings",
  emulation: "Emulators, RomM and sources",
  artwork: "Art, themes and the launch",
  gameThemes: "Music on game pages",
  music: "Sources, folders and sound",
  cinema: "Playback, subtitles and Live TV",
  homeAssistant: "Jarvis at home",
  mcp: "The MCP server for an AI agent",
  system: "Health, backups and power",
};

/** The categories in a few named groups, in the order the list shows them. A category no group names goes last. */
export const CATEGORY_GROUPS: [string, string[]][] = [
  // 3.0.0 (2.5.0 tour P1): was "Core", which held a category also called Core (the Control Center), so "Core" sat inside "Core".
  ["Look and sound", ["appearance", "video", "audio", "devices", "center"]],
  ["Games", ["library", "controllers", "emulation", "artwork", "gameThemes", "gaming"]],
  ["Watch", ["cinema", "streaming"]],
  ["Music", ["music"]],
  ["Home", ["homeAssistant"]],
  ["System", ["system", "accounts", "mcp"]],
];

/** The shown categories, sorted into the groups, with the group's name before its first one. */
export function groupCategories<C extends readonly [string, ...unknown[]]>(categories: readonly C[]): { heading?: string; category: C }[] {
  const out: { heading?: string; category: C }[] = [];
  const placed = new Set<string>();
  for (const [name, ids] of CATEGORY_GROUPS) {
    let first = true;
    for (const id of ids) {
      const category = categories.find(([entry]) => entry === id);
      if (!category) continue;
      out.push(first ? { heading: name, category } : { category });
      placed.add(id);
      first = false;
    }
  }
  for (const category of categories) if (!placed.has(category[0])) out.push({ category });
  return out;
}
