// Core 3.3.0 (board T25Systems: "FinalBurn Neo and MAME both play arcade games. A game found in both shows once, with a
// choice under X"): the pure rule. No imports, so node's tests read it as it is (arcadeTwins.test.mjs).

export type ArcadeId = "arcade" | "fbneo";
export type ArcadeGame = { id: string; name: string; emulationPlatform?: string | null; installed: boolean; lastPlayed?: number | null };
export type Twin<T> = { key: string; name: string; shown: ArcadeId; other: T };

const IDS: readonly ArcadeId[] = ["arcade", "fbneo"];
const isArcade = (id: string | null | undefined): id is ArcadeId => id === "arcade" || id === "fbneo";

/** The whole name, letter case and extra spaces aside: different versions of a game keep their own tiles. */
export const twinKey = (name: string) => name.toLowerCase().replace(/\s+/g, " ").trim();

/** Which emulator a twin plays with: his pick, else the one on this PC, else the one he played last, else MAME. */
function shownWith(sides: Record<ArcadeId, readonly ArcadeGame[]>, pick: string | undefined): ArcadeId {
  if (isArcade(pick)) return pick;
  const here = (id: ArcadeId) => sides[id].some((game) => game.installed);
  if (here("arcade") !== here("fbneo")) return here("arcade") ? "arcade" : "fbneo";
  const played = (id: ArcadeId) => Math.max(0, ...sides[id].map((game) => game.lastPlayed ?? 0));
  return played("fbneo") > played("arcade") ? "fbneo" : "arcade";
}

/** The games that are in both: which ids the lists leave out, and each shown game's other copy for its X sheet. */
export function arcadeTwins<T extends ArcadeGame>(games: readonly T[], picks: Readonly<Record<string, string>>): { hidden: Set<string>; twins: Map<string, Twin<T>> } {
  const groups = new Map<string, Record<ArcadeId, T[]>>();
  for (const game of games) {
    const id = game.emulationPlatform;
    if (!isArcade(id)) continue;
    const key = twinKey(game.name);
    if (!key) continue;
    const sides = groups.get(key) ?? { arcade: [], fbneo: [] };
    sides[id].push(game);
    groups.set(key, sides);
  }
  const hidden = new Set<string>();
  const twins = new Map<string, Twin<T>>();
  for (const [key, sides] of groups) {
    if (!sides.arcade.length || !sides.fbneo.length) continue;
    const shown = shownWith(sides, picks[key]);
    for (const id of IDS) for (const game of sides[id]) {
      if (id !== shown) hidden.add(game.id);
      twins.set(game.id, { key, name: game.name, shown, other: sides[id === "arcade" ? "fbneo" : "arcade"][0] });
    }
  }
  return { hidden, twins };
}

export const ARCADE_WITH: Record<ArcadeId, string> = { arcade: "MAME", fbneo: "FinalBurn Neo" };
