// Core 3.4.0 (board M34Search): the words on a game's cover in Search, pure so shapes.test.mjs runs it.

/** The mark on the cover: the console for an emulated game, "Installed" for one on this PC, "Owned" in the Store's list,
 *  "Game Pass" for a catalog game; nothing for an uninstalled PC game (its line says so). */
export function searchBadge(game: { platform: string | null; installed: boolean; romm: boolean; pass: boolean; owned: boolean },
  words: { installed: string; owned: string; pass: string }): string | null {
  if (game.owned) return words.owned;
  if (game.platform) return game.platform.toUpperCase();
  if (game.pass) return words.pass;
  if (game.installed && !game.romm) return words.installed;
  return null;
}

/** The line under the cover: when it was last played, else its hours, else where it is. `lastPlayed` in seconds or ms. */
export function searchLine(game: { lastPlayed: number | null; playtimeMinutes: number | null; installed: boolean; romm: boolean; emulated: boolean; now: number },
  words: { ago: (at: number) => string; hours: string; server: string; pc: string; notInstalled: string }): string {
  if (game.lastPlayed && game.lastPlayed > 0) {
    const at = game.lastPlayed < 1e12 ? game.lastPlayed * 1000 : game.lastPlayed;
    if (at <= game.now) return words.ago(at);
  }
  if (game.playtimeMinutes && game.playtimeMinutes >= 60) return words.hours.replace("{n}", String(Math.round(game.playtimeMinutes / 60)));
  if (game.romm) return words.server;
  if (game.emulated) return words.pc;
  return game.installed ? words.pc : words.notInstalled;
}
