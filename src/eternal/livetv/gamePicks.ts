// Core 3.4.0 (M34Score, M34Tip): the best channel for one of his games, outside Live TV (Activities' games, the quick start).
// From what's already loaded (the channel list and the guide's sports); none when Live TV hasn't read them yet.
import { useLiveTv, type LiveChannel } from "./liveTvData";
import { sportsItems, useSports, type SportsItem } from "./sports";
import { rankContext } from "./watchMemory";

export function gameFor(teams: readonly string[]): SportsItem | null {
  const channels = useLiveTv.getState().status?.channels ?? [];
  const found = useSports.getState().found;
  if (!channels.length || !found || !teams.length) return null;
  const items = sportsItems(channels, found, Math.floor(Date.now() / 1000), rankContext);
  return items.find((entry) => teams.every((team) => entry.info.teams.some((known) => known.id === team)))
    ?? items.find((entry) => entry.info.teams.some((known) => teams.includes(known.id))) ?? null;
}

export const bestChannel = (teams: readonly string[]): LiveChannel | null => gameFor(teams)?.channel ?? null;
