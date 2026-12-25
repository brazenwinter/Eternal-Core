// Core 3.3.0 (N14, his 3.2.0 log: "smooth motion requested but display sync is not active", once, the next play fine).
// mpv's smooth motion is two settings that only work together: display sync (video-sync=display-resample, which mpv
// turns on itself a moment after a film starts) and interpolation. 3.2.0 read them once, 5 s after the picture ran,
// sometimes just after the next way had loaded, and only warned. Now: looked at again 2 s and 6 s later; if mpv never
// turns display sync on, both are set off together for this film (interpolation without display sync only adds work),
// and one line says so. Settings › Streaming's own switch is left as he set it.

/** "on": display sync is active (smooth motion works). "wait": look again. "off": set both off together. Pure. */
export function smoothStep(smooth: boolean, syncActive: string | null | undefined, looks: number): "on" | "wait" | "off" | "none" {
  if (!smooth) return "none";
  if (syncActive === "yes") return "on";
  return looks < 2 ? "wait" : "off";
}

/** How long to wait before each look again (after the first read at 5 s): 2 s, then 4 s more. */
export const SMOOTH_LOOKS_MS = [2000, 4000] as const;

type Mpv = { getText: (name: string) => Promise<string | null>; setProperty: (name: string, value: string) => Promise<unknown>; log: (level: "info" | "warn", line: string) => void };

/** Runs the looks for one film. `current()`: false once the film was closed or another one loaded. */
export async function settleSmoothMotion(smooth: boolean, firstRead: string | null | undefined, mpv: Mpv, current: () => boolean) {
  let sync = firstRead;
  for (let looks = 0; ; looks++) {
    const step = smoothStep(smooth, sync, looks);
    if (step === "none") return;
    if (step === "on") { if (looks > 0) mpv.log("info", `Cinema mpv display sync became active after ${SMOOTH_LOOKS_MS.slice(0, looks).reduce((a, b) => a + b, 0)} ms more; smooth motion is on`); return; }
    if (step === "off") {
      await mpv.setProperty("interpolation", "no").catch(() => {});
      await mpv.setProperty("video-sync", "audio").catch(() => {});
      mpv.log("warn", "Cinema mpv display sync never started for this film, so smooth motion and display sync are both off until the next one");
      return;
    }
    await new Promise((resolve) => setTimeout(resolve, SMOOTH_LOOKS_MS[looks]));
    if (!current()) return;
    sync = await mpv.getText("display-sync-active").catch(() => null);
  }
}
