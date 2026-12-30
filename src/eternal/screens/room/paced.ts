// Core 4.0.0 (room slice): one monitor channel's pacing, by the page contract: once a second at most, only on a change.
// Pure (no imports but a pure rule), so roomFeeder.test.mjs runs it with a fake emitter and clock.
import { sendDelay } from "./followRules.ts";

type Emit = (channel: string, data: unknown) => void;

/** Pure enough to test with a fake emitter and clock: one channel's pacing (once a second at most, only on a change). */
export function pacedChannel(channel: string, emit: Emit, now: () => number = Date.now, later: (run: () => void, ms: number) => unknown = setTimeout,
  cancel: (timer: unknown) => void = (timer) => clearTimeout(timer as number)) {
  let sentKey: string | null = null;
  let sentAt = -Infinity;
  let timer: unknown = null;
  let waiting: unknown = undefined;
  const flush = () => {
    timer = null;
    const key = JSON.stringify(waiting ?? null);
    if (key === sentKey) return;
    sentKey = key; sentAt = now();
    emit(channel, waiting ?? null);
  };
  return {
    push(data: unknown) {
      waiting = data;
      const delay = sendDelay(sentKey, sentAt, JSON.stringify(data ?? null), now());
      if (delay === null) { if (timer) { cancel(timer); timer = null; } return; }
      if (timer) return;
      if (delay === 0) flush(); else timer = later(flush, delay);
    },
    /** The monitor came back: what it shows now goes again. */
    reset() { sentKey = null; sentAt = -Infinity; },
    stop() { if (timer) cancel(timer); timer = null; },
  };
}

