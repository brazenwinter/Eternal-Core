// Core 2.2.0 (2.1.0 tour: Counter-Strike 2 showed story hours): which of HowLongToBeat's lengths a game shows. A
// multiplayer-only game shows no story lengths; where HowLongToBeat has multiplayer hours, Options shows those alone.
// No imports, so node's test runner loads it as it stands.

export type BeatTimes = { main: number; extras: number; completionist: number; multiplayer?: number; multiplayerOnly?: boolean };

/** The story lengths to show, in order, with their labels; none for a multiplayer-only game. */
export function storyLengths(times: BeatTimes | null | undefined): [label: string, hours: number][] {
  if (!times || times.multiplayerOnly) return [];
  return ([["Main", times.main], ["Main + extras", times.extras], ["Completionist", times.completionist]] as [string, number][])
    .filter(([, hours]) => hours > 0);
}

/** Multiplayer hours worth showing: only for a game with no story lengths to show. */
export function multiplayerHours(times: BeatTimes | null | undefined): number {
  if (!times || storyLengths(times).length) return 0;
  return times.multiplayer && times.multiplayer > 0 ? times.multiplayer : 0;
}

/** The length the page's short "12/32 hours" measures against: the main story, or the next one once that's passed.
 *  Null for a game with no story lengths (the page keeps Aster's own Played figure then). */
export function beatGoal(times: BeatTimes | null | undefined, played: number): number | null {
  const lengths = storyLengths(times).map(([, hours]) => hours);
  if (!lengths.length) return null;
  return lengths.find((hours) => played < hours) ?? lengths[lengths.length - 1];
}
