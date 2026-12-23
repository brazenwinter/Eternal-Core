// Core 2.4.0: the pure rule behind system/pageChoices.ts (no imports, so node's tests can load it).

/** The settings' value wins; else the page-storage copy, which is copied into the settings once they have loaded. */
export function resolveChoice<T>(saved: T | undefined, cached: T | undefined, loaded: boolean, alreadyCopied: boolean):
  { value: T | undefined; copy: boolean } {
  if (saved !== undefined) return { value: saved, copy: false };
  return { value: cached, copy: cached !== undefined && loaded && !alreadyCopied };
}
