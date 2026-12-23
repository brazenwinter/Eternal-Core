// Core 2.4.0: Up next's changes as pure steps (the screen shows them at once; youtube_music_order.rs makes the same
// change and its event confirms it). Pure: node tests import it.

export type QueueEntryLike = { id: string; uri: string };
export type QueueChange =
  | { action: "remove" | "jump"; id: string; uri: string }
  | { action: "move"; id: string; uri: string; to: number }
  | { action: "next" | "add"; id: string; uri: string; entry: QueueEntryLike & Record<string, unknown> };
export type QueueLike<E extends QueueEntryLike> = { current: E | null; next: E[] };

/** The queue after `change` (unchanged when the entry isn't there). */
export function applyQueueChange<E extends QueueEntryLike>(queue: QueueLike<E>, change: QueueChange): QueueLike<E> {
  if (change.action === "next" || change.action === "add") {
    const entry = change.entry as unknown as E;
    return change.action === "next" ? { current: queue.current, next: [entry, ...queue.next] } : { current: queue.current, next: [...queue.next, entry] };
  }
  const at = queue.next.findIndex((entry) => entry.id === change.id && entry.uri === change.uri);
  if (at < 0) return queue;
  if (change.action === "remove") return { current: queue.current, next: queue.next.filter((_, index) => index !== at) };
  if (change.action === "jump") return { current: queue.next[at], next: queue.next.slice(at + 1) };
  if (change.action !== "move") return queue;
  const next = [...queue.next];
  const [moved] = next.splice(at, 1);
  next.splice(Math.max(0, Math.min(change.to, next.length)), 0, moved);
  return { current: queue.current, next };
}
