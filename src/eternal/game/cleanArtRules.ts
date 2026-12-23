// Core 2.5.0 (2.4.0 tour, Emulation: "If rating can be removed that would be nice", his yes to Question 2): the rules
// behind clean box art from SteamGridDB with his own key. Leaf file, tested by cleanArtRules.test.mjs.

/** What Core remembers of one game's lookup: the art it found ("" for none), when, and whether a key was set then. */
export type CleanEntry = { url: string; at: number; keyed?: boolean };

export const MISS_MS = 24 * 3600 * 1000;

/** A libretro front box (a whole scan, rating and all) rather than clean art. */
export const isBoxScan = (url: string) => url.startsWith("https://thumbnails.libretro.com/");

/** Whether to ask Rust again. Clean art found stays. With a key now and none at the last lookup, a scan or a miss is
 *  asked again at once (clean art may replace it); otherwise a miss is asked again after a day, a scan never. */
export function needsAsk(entry: CleanEntry | undefined, hasKey: boolean, now: number): boolean {
  if (!entry) return true;
  if (entry.url && !isBoxScan(entry.url)) return false;
  if (hasKey && !entry.keyed) return true;
  return !entry.url && now - entry.at >= MISS_MS;
}

/** The log's count: how many of the games asked about show clean art. */
export function cleanCount(keys: Iterable<string>, saved: Readonly<Record<string, CleanEntry>>): { clean: number; of: number } {
  let clean = 0, of = 0;
  for (const key of keys) {
    of++;
    const url = saved[key]?.url;
    if (url && !isBoxScan(url)) clean++;
  }
  return { clean, of };
}

/** "[core:boxart] clean art for 12 of 40 (SteamGridDB key: yes)". Never the key. */
export const cleanLine = (count: { clean: number; of: number }, hasKey: boolean) =>
  `[core:boxart] clean art for ${count.clean} of ${count.of} (SteamGridDB key: ${hasKey ? "yes" : "no"})`;
