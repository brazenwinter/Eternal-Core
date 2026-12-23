// Core 2.4.0: ready on highlight (2.3.0 review, "Picking a song": Legacy looked a song up about 90 ms after it was
// highlighted). A moment after a song is highlighted the player is asked to make it ready; a newer highlight before
// that moment replaces it, so only the song you stop on is looked up (Rust cancels a lookup a newer one replaces).
// Pure: node tests drive it with their own timers.

export type Timers = { set: (run: () => void, ms: number) => unknown; clear: (handle: unknown) => void };
const realTimers: Timers = { set: (run, ms) => setTimeout(run, ms), clear: (handle) => clearTimeout(handle as ReturnType<typeof setTimeout>) };

/** `ask(id)` runs `delay` ms after the last `highlight(id)`; `highlight(null)` (a non-song) cancels. */
export function createHighlighter(ask: (id: string) => void, delay = 250, timers: Timers = realTimers) {
  let pending: unknown;
  let last: string | null = null;
  return (id: string | null) => {
    if (pending !== undefined) timers.clear(pending);
    pending = undefined;
    if (!id) { last = null; return; }
    if (id === last) return; // already asked for this one
    pending = timers.set(() => { pending = undefined; last = id; ask(id); }, delay);
  };
}
