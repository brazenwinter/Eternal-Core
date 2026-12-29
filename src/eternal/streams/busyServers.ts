// Core 3.4.0 (drawing 25, board M34Links): a server that answered "too many requests" is left alone for a while, and every
// link on it waits, not only the one that was refused. Kept in memory for this run only, by a one-way hash of the host (a
// link can hold a key), never logged. A good answer from that server clears it at once.
import { useSyncExternalStore } from "react";
import { identityHash } from "./wayRules";
import { busyMinutes, hostOf } from "./busyRules";

const busy = new Map<string, number>();
const listeners = new Set<() => void>();
let version = 0;
const tell = () => { version++; listeners.forEach((listener) => listener()); };
const keyOf = (url: string | undefined) => { const host = hostOf(url); return host ? identityHash(host) : undefined; };

export function markServerBusy(url: string | undefined, asked?: number) {
  const key = keyOf(url);
  if (!key) return;
  busy.set(key, Date.now() + busyMinutes(asked) * 60_000);
  tell();
}

export function clearServerBusy(url: string | undefined) {
  const key = keyOf(url);
  if (key && busy.delete(key)) tell();
}

/** When the server of `url` will be tried again, or undefined when it isn't busy. */
export function serverBusyUntil(url: string | undefined): number | undefined {
  const key = keyOf(url);
  const until = key ? busy.get(key) : undefined;
  if (until === undefined) return undefined;
  if (until <= Date.now()) { busy.delete(key!); return undefined; }
  return until;
}

export function useBusyServers(): number {
  return useSyncExternalStore((listener) => { listeners.add(listener); return () => { listeners.delete(listener); }; }, () => version);
}
