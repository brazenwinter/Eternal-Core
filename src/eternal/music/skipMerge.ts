// Core 3.3.0 (N5, his 3.2.0 tour: "Next not working", the log: the first Next took 3 s, then three more presses fired
// back to back and skipped four songs). A Next or Previous pressed while the last one is still on its way merges into
// it: nothing more is sent and the screens don't run ahead. Rust (ytm_player.rs `skip_pending`) and the page
// (ytm_player.js `stepMerge`) hold the same rule, so a press from any screen merges the same way. Pure.

/** How long a press counts as on its way at most (the page's own checks end by then). */
export const SKIP_PENDING_MS = 6000;

export type SentSkip = { at: number; from: string | null };

/** Whether a press at `at` merges into `last`: under 6 s since it, and no new song has arrived yet (one that isn't
 *  still loading and isn't the song the last press left). */
export function skipMerges(last: SentSkip | null, at: number, now: { videoId?: string | null; loading?: boolean } | null | undefined): boolean {
  if (!last || at - last.at >= SKIP_PENDING_MS) return false;
  const arrived = !!now && !now.loading && (now.videoId ?? null) !== last.from;
  return !arrived;
}
