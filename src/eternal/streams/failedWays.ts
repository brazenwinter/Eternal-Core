// Core 3.3.0 (his 3.2.0 tour, V3): a way that played an add-on's error clip (or showed no picture) is dimmed "Didn't work
// last time" for a day, and tried after the others. Kept by a hash of the way's identity (wayRules.ts identityOf: the
// torrent and file, the file name and size, or the link), in this page's own storage. A stream's link can hold a debrid
// key, so it is never kept, only a one-way hash of it, and never logged.
import { FAILED_FOR_MS, identityHash, stillFailed } from "./wayRules";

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

// Core 3.4.0 (code check N1308): the day is checked on every read, so a mark never outlasts it while Core stays open.
export function wayFailed(identity: string | undefined): boolean {
  if (!identity) return false;
  const at = failedWays()[identityHash(identity)];
  return at !== undefined && Date.now() - at < FAILED_FOR_MS;
}

function save(next: Record<string, number>) {
  cache = next;
  try { localStorage.setItem(KEY, JSON.stringify(cache)); } catch { /* storage unavailable: it lasts this run */ }
  listeners.forEach((listener) => listener());
}

/** Core 3.4.0 (code check N1308): a way that then played for real (two minutes in, long enough) loses its mark at once. */
export function clearWayFailed(identity: string | undefined) {
  if (!identity) return;
  const hash = identityHash(identity);
  if (!(hash in failedWays())) return;
  const { [hash]: _gone, ...rest } = failedWays();
  save(stillFailed(rest, Date.now()));
}

export function markWayFailed(identity: string | undefined) {
  if (!identity) return;
  save({ ...stillFailed(failedWays(), Date.now()), [identityHash(identity)]: Date.now() });
}

export function onFailedWays(listener: () => void): () => void {
  listeners.add(listener);
  return () => { listeners.delete(listener); };
}
