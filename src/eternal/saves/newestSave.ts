// Core 3.5.0 (code check N0504, his yes 27 Dec 9:49 PM; drawing 50's third card): when the newest save on the server didn't
// come down, Core asks before the game starts, instead of starting on this PC's older save and splitting his progress.
// Asked only when Core knows a newer one was there (RomM's save is newer, or he chose the server's save); a server that
// doesn't answer at all keeps today's calm notice and the game starts. Pure, for the node tests.
import type { SaveAnswer } from "./saveWords";

export type NewestPick = "not-now" | "again" | "without";

/** Whether to ask: the sync failed or ran late, and the newer save is known to be on the server. */
export function newestMissing(answer: Pick<SaveAnswer, "state" | "rommAt" | "pcAt">, choseServer: boolean): boolean {
  if (answer.state !== "failed" && answer.state !== "late") return false;
  if (choseServer) return true;
  return answer.rommAt != null && (answer.pcAt == null || answer.rommAt > answer.pcAt);
}

/** The question's words. `when` turns seconds into "yesterday, 8:40 PM" style words. */
export function newestWords(pcAt: number | null, when: (seconds: number) => string) {
  return {
    title: "Your newest save didn't come down",
    context: pcAt ? `The save on this PC is from ${when(pcAt)}.` : "There's no save for it on this PC yet.",
    note: "Start without it?",
    // His yes (27 Dec): Not now first. Not now doesn't start the game; nothing changes on either side.
    rows: [
      { pick: "not-now" as const, label: "Not now", sub: "The game doesn't start, nothing changes" },
      { pick: "again" as const, label: "Try again", sub: "Ask your server once more" },
      { pick: "without" as const, label: "Start without it", sub: "Play on this PC's save; the server's stays as it is" },
    ],
  };
}
