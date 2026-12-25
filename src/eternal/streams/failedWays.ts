// Core 3.3.0 (his 3.2.0 tour, V3): a way that played an add-on's error clip (or showed no picture) is dimmed "Didn't work
// last time" for a day, and tried after the others. Kept by a hash of the way's identity (wayRules.ts identityOf: the
// torrent and file, the file name and size, or the link), in this page's own storage. A stream's link can hold a debrid
// key, so it is never kept, only a one-way hash of it, and never logged.
import { identityHash, stillFailed } from "./wayRules";

const KEY = "core-failed-ways";

function load(): Record<string, number> {
  try {
    const saved = JSON.parse(localStorage.getItem(KEY) ?? "{}") as Record<string, number>;
    return saved && typeof saved === "object" ? stillFailed(saved, Date.now()) : {};
  } catch { return {}; }
}

let cache: Record<string, number> | null = null;
const listeners = new Set<() => void>();

export function failedWays(): Record<string, number> { return cache ??= load(); }

export function wayFailed(identity: string | undefined): boolean { return !!identity && identityHash(identity) in failedWays(); }

export function markWayFailed(identity: string | undefined) {
  if (!identity) return;
  cache = { ...stillFailed(failedWays(), Date.now()), [identityHash(identity)]: Date.now() };
  try { localStorage.setItem(KEY, JSON.stringify(cache)); } catch { /* storage unavailable: it lasts this run */ }
  listeners.forEach((listener) => listener());
}

export function onFailedWays(listener: () => void): () => void {
  listeners.add(listener);
  return () => { listeners.delete(listener); };
}
