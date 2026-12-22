// Core 2.3.0, the Control Center's small rules with no imports (tested by cc23.test.mjs).

/** Now Playing's pages (T22QuickResume): the game you're in first, then your Quick Resume games in their order, once each. */
export function nowPlayingPages(running: string, slot: readonly string[]): string[] {
  return [running, ...slot.filter((id, at) => id !== running && slot.indexOf(id) === at)];
}

/** The Speed dial page's pins: always six places, filled in order, the rest empty (null). */
export function dialSlots<T>(pins: readonly T[], size = 6): (T | null)[] {
  return Array.from({ length: size }, (_, at) => pins[at] ?? null);
}
