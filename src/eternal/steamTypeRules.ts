// Core 2.3.0: which of Steam's own app types aren't something you play (kept in step with is_tool_type in
// src-tauri/src/eternal/steam_types.rs). Games, demos, betas (playtests) and mods stay games; an unknown type never
// makes a tool.
const NON_GAME = new Set(["tool", "application", "config", "music", "video", "media", "hardware", "plugin", "dlc",
  "series", "episode", "guide", "comic", "advertising"]);

export function isToolType(kind: string | null | undefined): boolean {
  return !!kind && NON_GAME.has(kind.trim().toLowerCase());
}
