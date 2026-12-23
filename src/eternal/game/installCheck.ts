// Core 3.0.0 (2.5.0 tour, review B2: "after download finished game view still said install until it was closed and
// reopened"): Steam's live answer can say installed a moment before Steam writes its record on disk, and Aster's library
// scan reads only the record. Rust now waits for the record (up to a minute, steam_remote.rs), and here, if the one rescan
// after "done" still finds the game not installed, Core looks again at 3, 10 and 30 seconds. The open game page reads the
// library, so it turns from Install to Play when the rescan does. Every step is logged with [core:install].
// A leaf with no imports, so the node tests load it as it is.

/** Seconds after "done" at which Core rescans again while the game still reads as not installed. */
export const RESCAN_AFTER_S = [3, 10, 30] as const;

export type InstallCheck = {
  id: string;
  name: string;
  /** Whether the library copy reads as installed now. */
  installed: () => boolean;
  /** A fresh library scan (store.ts `rescanFresh`). */
  rescan: () => Promise<void>;
  log: (line: string) => void;
  /** Runs once when the game reads as installed (moves the open page to the library's copy). */
  onInstalled?: () => void;
  /** Test seam. */
  wait?: (ms: number) => Promise<void>;
};

const following = new Set<string>();

/** After the rescan that follows "done": nothing to do when the game reads as installed; otherwise the later rescans.
 *  Resolves with the second it was seen installed (0 for at once), or null when it never was. One follow per game. */
export async function followUntilInstalled(check: InstallCheck): Promise<number | null> {
  const { id, name, installed, rescan, log } = check;
  if (installed()) { log(`[core:install] ${name}: installed in the library after the download finished`); return 0; }
  if (following.has(id)) return null;
  following.add(id);
  const wait = check.wait ?? ((ms: number) => new Promise<void>((done) => setTimeout(done, ms)));
  try {
    log(`[core:install] ${name}: the download finished but the library still reads it as not installed (the launcher's record may lag); looking again at ${RESCAN_AFTER_S.join(", ")} s`);
    let at = 0;
    for (const second of RESCAN_AFTER_S) {
      await wait((second - at) * 1000);
      at = second;
      try { await rescan(); }
      catch (error) { log(`[core:install] ${name}: the ${second} s rescan failed: ${error instanceof Error ? error.message : String(error)}`); continue; }
      if (installed()) {
        log(`[core:install] ${name}: installed at the ${second} s rescan; the game page shows Play`);
        check.onInstalled?.();
        return second;
      }
      log(`[core:install] ${name}: still not installed at the ${second} s rescan`);
    }
    log(`[core:install] ${name}: not installed after ${at} s of rescans; the launcher's record for it may not be written yet (Steam: the game's appmanifest)`);
    return null;
  } finally {
    following.delete(id);
  }
}
